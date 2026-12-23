<script setup lang="ts">
import { watch } from 'vue'

import { Loader2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { type CriticalConfirmBody, useCriticalConfirm } from '@/composables/useCriticalConfirm'

import Button from '@/components/ui/button/Button.vue'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
} from '@/components/ui/responsive-dialog'

import CriticalConfirmFields from '@/components/admin/platform/CriticalConfirmFields.vue'
import CriticalConfirmHeader from '@/components/admin/platform/CriticalConfirmHeader.vue'

import { toastApiError } from '@/lib/api-errors'

/**
 * A critical superadmin action, confirmed: why (for the admin log) and the
 * password, unless it was confirmed on this device in the last 10 minutes.
 *
 * `action` gets the reason and password and sends the request. On success the
 * dialog emits `done` with what it returned and closes. A refusal of the
 * password or the reason is shown in the form and the dialog stays open; any
 * other error is toasted, emitted as `error` (the caller may close then) and
 * leaves the dialog open too.
 */
const props = withDefaults(
  defineProps<{
    open: boolean
    /** Defaults to "Confirm your password". */
    title?: string
    /** Plain text; the `description` slot takes markup (names in bold). */
    description?: string
    confirmLabel?: string
    destructive?: boolean
    action: (body: CriticalConfirmBody) => Promise<unknown>
  }>(),
  { title: undefined, description: undefined, confirmLabel: undefined, destructive: false },
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  done: [result: unknown]
  error: [error: unknown]
}>()

defineSlots<{
  /** What is about to happen, with names in `<strong>`. */
  description?: () => unknown
  /** Fields of the action itself, above the reason (a message to the person, say). */
  default?: () => unknown
}>()

const { t } = useI18n()
const confirm = useCriticalConfirm()

watch(
  () => props.open,
  (open) => {
    if (open) void confirm.open()
  },
  { immediate: true },
)

function close(value: boolean) {
  // Not halfway through a request: its answer decides what the dialog shows.
  if (!value && confirm.submitting) return
  emit('update:open', value)
}

async function onConfirm() {
  if (!confirm.canSubmit) return
  try {
    // Wrapped, so an action that resolves to nothing still counts as done.
    const outcome = await confirm.submit(async (body) => ({ value: await props.action(body) }))
    if (!outcome) return
    emit('done', outcome.value)
    emit('update:open', false)
  } catch (error) {
    toastApiError(error)
    emit('error', error)
  }
}
</script>

<template>
  <ResponsiveDialog :open="props.open" @update:open="close">
    <ResponsiveDialogContent data-testid="critical-confirm-dialog">
      <CriticalConfirmHeader :title="props.title ?? t('adminPlatform.reauth.title')">
        <template v-if="$slots.description || props.description" #description>
          <slot name="description">{{ props.description }}</slot>
        </template>
      </CriticalConfirmHeader>

      <ResponsiveDialogBody class="space-y-4 pb-2">
        <slot />
        <CriticalConfirmFields :confirm="confirm" @submit="onConfirm" />
      </ResponsiveDialogBody>

      <ResponsiveDialogFooter>
        <Button variant="outline" :disabled="confirm.submitting" @click="close(false)">
          {{ t('common.actions.cancel') }}
        </Button>
        <Button
          :variant="props.destructive ? 'destructive' : 'default'"
          :disabled="!confirm.canSubmit"
          :aria-busy="confirm.submitting ? 'true' : undefined"
          data-testid="critical-confirm-submit"
          @click="onConfirm"
        >
          <Loader2 v-if="confirm.submitting" class="size-4 animate-spin" aria-hidden="true" />
          {{ props.confirmLabel ?? t('adminPlatform.reauth.confirm') }}
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>
