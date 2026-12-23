<script setup lang="ts">
/**
 * Redeem an email-verification link.
 *
 * There is nothing to fill in, so the request goes out on mount and the screen
 * reports what came back. Four outcomes, and each one gets its own words:
 * confirming, confirmed, expired, and spent-or-unknown.
 *
 * The server cannot tell "already used" apart from "never existed" without
 * leaking which links it has issued, so both arrive as `auth.invalid_token` and
 * share a panel — whose copy names the likely case, since a link opened twice is
 * far more common than a forged one, and in that case the address is already
 * confirmed and nothing is wrong.
 *
 * Verification is a nudge, not a gate (login is never blocked on it), so every
 * outcome offers a way onwards rather than leaving the visitor stranded.
 *
 * One link asks for more. For an address in `SUPERADMIN_EMAILS` confirming it
 * makes the account the platform administrator, and the mailbox says nothing
 * about who chose the password: somebody else may have registered the address
 * first. So the server answers `auth.password_required`, the link stays unspent,
 * and this screen asks for a password and sends the link again with it. That
 * takes the account over like a reset and signs every device out, this one
 * included, so it ends on "sign in".
 */
import { computed, nextTick, onMounted, ref } from 'vue'

import { CircleCheckBigIcon, KeyRoundIcon, LoaderIcon, MailWarningIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import { useAuthStore } from '@/stores/auth'

import { useAuth } from '@/composables/useAuth'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import AuthShell from '@/components/auth/AuthShell.vue'
import PasswordRequirement from '@/components/auth/PasswordRequirement.vue'
import { refocusSubmit } from '@/components/auth/form-focus'
import FormError from '@/components/utils/FormError.vue'

import { client } from '@/client/client.gen'
import { normalizeApiError, toastApiError } from '@/lib/api-errors'

type VerificationState =
  'pending' | 'choosePassword' | 'success' | 'administrator' | 'expired' | 'invalid'

/** Mirrors `settings.PASSWORD_MIN_LENGTH`; see the note in `RegisterView.vue`. */
const PASSWORD_MIN_LENGTH = 8

/** Mirrors `BCRYPT_MAX_PASSWORD_BYTES`; see the note in `RegisterView.vue`. */
const PASSWORD_MAX_BYTES = 72

const { t } = useI18n()
const route = useRoute()
const authStore = useAuthStore()
const { isAuthenticated } = useAuth()

const state = ref<VerificationState>('pending')
const token = typeof route.query.token === 'string' ? route.query.token : ''

const password = ref('')
const confirmPassword = ref('')
const attempted = ref(false)
const busy = ref(false)
const submitError = ref<string | null>(null)
const formRef = ref<HTMLFormElement | null>(null)
const shellRef = ref<InstanceType<typeof AuthShell> | null>(null)

const passwordLongEnough = computed(() => password.value.length >= PASSWORD_MIN_LENGTH)
const passwordError = computed(() => {
  if (!attempted.value) return undefined
  if (!passwordLongEnough.value) return t('auth.password.minLength', { min: PASSWORD_MIN_LENGTH })
  if (new TextEncoder().encode(password.value).length > PASSWORD_MAX_BYTES)
    return t('auth.password.maxBytes')
  return undefined
})
const confirmError = computed(() =>
  attempted.value && password.value !== confirmPassword.value
    ? t('auth.password.mismatch')
    : undefined,
)

const heading = computed(() => t(`auth.verifyEmail.${state.value}.title`))
const description = computed(() => t(`auth.verifyEmail.${state.value}.description`))

/** A dead link is not a moment to open with "now we can reach you". */
const isProblem = computed(() => state.value === 'expired' || state.value === 'invalid')

const stateIcon = computed(() => {
  if (state.value === 'pending') return LoaderIcon
  if (state.value === 'choosePassword') return KeyRoundIcon
  if (state.value === 'success' || state.value === 'administrator') return CircleCheckBigIcon
  return MailWarningIcon
})

/** Send the link, with the password once the server has asked for one. */
async function redeem(withPassword?: string): Promise<void> {
  // Public endpoint — the link has to work in whichever browser the mail was
  // opened in, signed in or not.
  await client.post<unknown, unknown, true>({
    url: '/auth/verify-email',
    body: withPassword === undefined ? { token } : { token, password: withPassword },
    throwOnError: true,
  })
}

async function choosePassword(): Promise<void> {
  attempted.value = true
  submitError.value = null
  if (passwordError.value || confirmError.value) return
  busy.value = true
  try {
    await redeem(password.value)
    state.value = 'administrator'
    // Every session of the account was just signed out, this one included.
    if (isAuthenticated.value) await authStore.logout()
  } catch (error) {
    const code = normalizeApiError(error).code
    if (code === 'auth.token_expired') state.value = 'expired'
    else if (code === 'auth.invalid_token') state.value = 'invalid'
    else submitError.value = toastApiError(error).message
  } finally {
    busy.value = false
    await nextTick()
    if (state.value === 'choosePassword') void refocusSubmit(formRef.value)
    // The form is gone, and focus with it: read out what came of it instead.
    else shellRef.value?.focusTitle()
  }
}

onMounted(async () => {
  if (!token) {
    state.value = 'invalid'
    return
  }

  try {
    await redeem()
    state.value = 'success'

    // Someone who verified in the browser they are already signed in to should
    // not keep seeing the "unverified" badge until their next reload.
    if (isAuthenticated.value) {
      try {
        await authStore.loadProfile()
      } catch {
        // Cosmetic only: the address is verified either way.
      }
    }
  } catch (error) {
    const code = normalizeApiError(error).code
    if (code === 'auth.password_required') state.value = 'choosePassword'
    else state.value = code === 'auth.token_expired' ? 'expired' : 'invalid'
  }
})
</script>

<template>
  <AuthShell
    ref="shellRef"
    hero="verifyEmail"
    :hero-problem="isProblem"
    :icon="stateIcon"
    :busy="state === 'pending'"
    :tone="isProblem ? 'destructive' : 'primary'"
    :title="heading"
    :description="description"
    :description-testid="`verify-email-${state}`"
  >
    <form
      v-if="state === 'choosePassword'"
      ref="formRef"
      class="space-y-4"
      novalidate
      data-testid="verify-email-password-form"
      @submit.prevent="choosePassword"
    >
      <div class="space-y-2">
        <Label for="verify-password">{{ t('auth.resetPassword.fields.password.label') }}</Label>
        <Input
          id="verify-password"
          v-model="password"
          type="password"
          autocomplete="new-password"
          data-testid="input-password"
          :aria-invalid="Boolean(passwordError)"
          :placeholder="t('auth.resetPassword.fields.password.placeholder')"
        />
        <p class="text-sm" aria-live="polite">
          <PasswordRequirement
            :label="t('auth.password.requirement.unmet', { min: PASSWORD_MIN_LENGTH })"
            :met-label="t('auth.password.requirement.met')"
            :met="passwordLongEnough"
            :message="passwordError"
          />
        </p>
      </div>
      <div class="space-y-2">
        <Label for="verify-confirm-password">
          {{ t('auth.resetPassword.fields.confirmPassword.label') }}
        </Label>
        <Input
          id="verify-confirm-password"
          v-model="confirmPassword"
          type="password"
          autocomplete="new-password"
          data-testid="input-confirm-password"
          :aria-invalid="Boolean(confirmError)"
          :placeholder="t('auth.resetPassword.fields.confirmPassword.placeholder')"
        />
        <p v-if="confirmError" class="text-sm text-destructive">{{ confirmError }}</p>
      </div>

      <FormError :message="submitError" />

      <Button class="w-full" type="submit" :disabled="busy" data-testid="btn-verify-password">
        <LoaderIcon v-if="busy" class="size-4 animate-spin" />
        {{
          busy
            ? t('auth.verifyEmail.choosePassword.submitting')
            : t('auth.verifyEmail.choosePassword.submit')
        }}
      </Button>
    </form>

    <div v-else-if="state === 'administrator'">
      <Button class="w-full" as-child data-testid="link-sign-in">
        <RouterLink :to="{ name: 'login' }">
          {{ t('auth.verifyEmail.actions.signIn') }}
        </RouterLink>
      </Button>
    </div>

    <div v-else-if="state !== 'pending'">
      <Button v-if="isAuthenticated" class="w-full" as-child data-testid="link-continue">
        <RouterLink :to="{ name: 'home' }">
          {{ t('auth.verifyEmail.actions.continue') }}
        </RouterLink>
      </Button>
      <Button v-else class="w-full" as-child data-testid="link-sign-in">
        <RouterLink :to="{ name: 'login' }">
          {{ t('auth.verifyEmail.actions.signIn') }}
        </RouterLink>
      </Button>
      <!-- Somebody whose address another person registered cannot sign in to ask for a new link. -->
      <RouterLink
        v-if="state === 'expired' && !isAuthenticated"
        class="mt-3 block text-center text-sm text-muted-foreground underline-offset-4 hover:underline"
        data-testid="link-forgot-password"
        :to="{ name: 'forgot-password' }"
      >
        {{ t('auth.login.actions.forgotPassword') }}
      </RouterLink>
    </div>
  </AuthShell>
</template>
