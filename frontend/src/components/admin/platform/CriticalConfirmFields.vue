<script setup lang="ts">
import { computed, nextTick, useId, watch } from 'vue'

import { ShieldCheck } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { REASON_MAX, REASON_MIN } from '@/composables/useCriticalConfirm'
import type { CriticalConfirm } from '@/composables/useCriticalConfirm'

import Input from '@/components/ui/input/Input.vue'
import Label from '@/components/ui/label/Label.vue'
import Skeleton from '@/components/ui/skeleton/Skeleton.vue'
import Textarea from '@/components/ui/textarea/Textarea.vue'

/**
 * The reason and password fields of a critical admin action, without a
 * dialog around them: `CriticalConfirmDialog` wraps them for a plain
 * confirmation, and a dialog with steps of its own (assigning an owner,
 * deleting an account) puts them in its last step, so dialogs never stack.
 * The state lives in the `useCriticalConfirm()` instance passed in.
 */
const props = defineProps<{ confirm: CriticalConfirm }>()

/** Enter in the password field: the surrounding dialog sends, as a form would. */
const emit = defineEmits<{ submit: [] }>()

const { t } = useI18n()
const uid = useId()
const ids = {
  reason: `${uid}-reason`,
  reasonHint: `${uid}-reason-hint`,
  reasonError: `${uid}-reason-error`,
  password: `${uid}-password`,
  passwordHint: `${uid}-password-hint`,
  passwordError: `${uid}-password-error`,
}

const reasonLength = computed(() => props.confirm.reason.trim().length)

const describedBy = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(' ') || undefined

/** For a dialog with steps: the reason field takes focus when its step appears. */
function focusReason() {
  document.getElementById(ids.reason)?.focus()
}
defineExpose({ focusReason })

watch(
  () => props.confirm.passwordFocus,
  async () => {
    await nextTick()
    document.getElementById(ids.password)?.focus()
  },
)
</script>

<template>
  <div class="space-y-4" data-testid="critical-confirm-fields">
    <div class="space-y-1.5">
      <div class="flex items-baseline justify-between gap-2">
        <Label :for="ids.reason" class="font-semibold">{{
          t('adminPlatform.reauth.reason')
        }}</Label>
        <span class="text-xs tabular-nums text-muted-foreground" aria-hidden="true">
          {{ t('adminPlatform.reauth.reasonCount', { count: reasonLength, max: REASON_MAX }) }}
        </span>
      </div>
      <Textarea
        :id="ids.reason"
        :model-value="props.confirm.reason"
        @update:model-value="props.confirm.setReason"
        rows="2"
        :maxlength="REASON_MAX"
        class="resize-none"
        data-testid="critical-confirm-reason"
        :aria-invalid="props.confirm.reasonError ? 'true' : undefined"
        :aria-describedby="
          describedBy(ids.reasonHint, props.confirm.reasonError && ids.reasonError)
        "
        :disabled="props.confirm.submitting"
      />
      <p :id="ids.reasonHint" class="text-sm text-muted-foreground">
        {{ t('adminPlatform.reauth.reasonHint', { min: REASON_MIN }) }}
      </p>
      <p
        v-if="props.confirm.reasonError"
        :id="ids.reasonError"
        class="text-sm text-destructive"
        data-testid="critical-confirm-reason-error"
      >
        {{ props.confirm.reasonError }}
      </p>
    </div>

    <div
      v-if="props.confirm.statusLoading"
      class="space-y-1.5"
      role="status"
      data-testid="critical-confirm-checking"
    >
      <span class="sr-only">{{ t('adminPlatform.reauth.checking') }}</span>
      <Skeleton class="h-4 w-28" />
      <Skeleton class="h-11 w-full" />
    </div>
    <div v-else-if="props.confirm.needsPassword" class="space-y-1.5">
      <Label :for="ids.password" class="font-semibold">
        {{ t('adminPlatform.reauth.password') }}
      </Label>
      <Input
        :id="ids.password"
        :model-value="props.confirm.password"
        @update:model-value="props.confirm.setPassword"
        @keydown.enter.prevent="emit('submit')"
        type="password"
        autocomplete="current-password"
        class="h-11"
        data-testid="critical-confirm-password"
        :aria-invalid="props.confirm.passwordError ? 'true' : undefined"
        :aria-describedby="
          describedBy(ids.passwordHint, props.confirm.passwordError && ids.passwordError)
        "
        :disabled="props.confirm.submitting || props.confirm.blocked"
      />
      <p :id="ids.passwordHint" class="text-sm text-muted-foreground">
        {{ t('adminPlatform.reauth.passwordHint') }}
      </p>
      <p
        v-if="props.confirm.passwordError"
        :id="ids.passwordError"
        class="text-sm text-destructive"
        data-testid="critical-confirm-password-error"
      >
        {{ props.confirm.passwordError }}
      </p>
    </div>
    <p
      v-else
      class="flex items-center gap-2 text-sm text-muted-foreground"
      data-testid="critical-confirm-grace"
    >
      <ShieldCheck class="size-4 shrink-0 text-primary" aria-hidden="true" />
      {{ t('adminPlatform.reauth.graceHolds') }}
    </p>

    <p
      v-if="props.confirm.formError"
      role="alert"
      class="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
      data-testid="critical-confirm-form-error"
    >
      {{ props.confirm.formError }}
    </p>
  </div>
</template>
