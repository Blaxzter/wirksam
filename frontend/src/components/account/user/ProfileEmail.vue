<script setup lang="ts">
/**
 * The account's email address, read-only: whether it is confirmed, and if not,
 * the button that sends a fresh link. The verify-email copy promises exactly
 * that ("ask for a new one from your profile"), and this is the profile it means.
 */
import { ref } from 'vue'

import { LoaderIcon, MailCheckIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

import { toastApiError } from '@/lib/api-errors'

const props = defineProps<{ email: string; verified: boolean }>()

const { t } = useI18n()
const { post } = useAuthenticatedClient()

const resending = ref(false)

/**
 * Ask for another confirmation link.
 *
 * The endpoint answers 202 whatever happens, so the message is about what we
 * sent rather than about what arrived; a rate limit is the one thing that comes
 * back as an error, and `toastApiError` already has the words for it.
 *
 * The button is `aria-disabled` while it waits, not `disabled`: that would drop
 * the keyboard focus it is holding.
 */
async function resendVerification() {
  if (resending.value) return
  resending.value = true
  try {
    await post<void>({ url: '/auth/resend-verification' })
    toast.success(
      t('user.settings.profile.current.messages.verificationSent', { email: props.email }),
    )
  } catch (error) {
    toastApiError(error)
  } finally {
    resending.value = false
  }
}
</script>

<template>
  <div class="space-y-2" data-testid="profile-email">
    <div class="flex flex-wrap items-center gap-2">
      <p class="text-sm font-medium">{{ t('user.settings.profile.current.fields.email') }}</p>
      <Badge :variant="verified ? 'outline' : 'secondary'">
        {{
          verified
            ? t('user.settings.profile.current.fields.verified')
            : t('user.settings.profile.current.fields.unverified')
        }}
      </Badge>
    </div>
    <p class="text-sm break-words text-muted-foreground">{{ email }}</p>
    <Button
      v-if="!verified"
      type="button"
      variant="outline"
      size="sm"
      class="h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal"
      :class="resending ? 'opacity-50' : ''"
      :aria-disabled="resending"
      data-testid="btn-resend-verification"
      @click="resendVerification"
    >
      <LoaderIcon v-if="resending" class="animate-spin" />
      <MailCheckIcon v-else />
      {{
        resending
          ? t('user.settings.profile.current.actions.resendingVerification')
          : t('user.settings.profile.current.actions.resendVerification')
      }}
    </Button>
  </div>
</template>
