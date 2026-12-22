<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import CriticalConfirmDialog from '@/components/admin/platform/CriticalConfirmDialog.vue'

import type { AdminCriticalConfirm } from '@/client/types.gen'
import { quoted } from '@/lib/admin-platform'

/**
 * Delete an event as superadmin (`DELETE /admin/events/{id}`), after a reason
 * and the password. Used by the platform's event list and by "Manage events"
 * for an event the superadmin does not own; each reloads its own list on
 * `done`. The success toast is shown here.
 */
const props = defineProps<{
  open: boolean
  event: { id: string; name: string } | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  done: []
}>()

const { t } = useI18n()
const { delete: del } = useAuthenticatedClient()

async function send(body: AdminCriticalConfirm) {
  if (!props.event) return
  await del({ url: `/admin/events/${props.event.id}`, body })
}

function onDone() {
  if (props.event) {
    toast.success(t('adminPlatform.events.toasts.deleted', { event: quoted(props.event.name, t) }))
  }
  emit('done')
}
</script>

<template>
  <CriticalConfirmDialog
    :open="props.open"
    :title="t('adminPlatform.events.delete.title')"
    :confirm-label="t('adminPlatform.events.delete.confirm')"
    destructive
    :action="send"
    @update:open="(value) => emit('update:open', value)"
    @done="onDone"
  >
    <template #description>
      <i18n-t keypath="adminPlatform.events.delete.description" scope="global">
        <template #event>
          <strong class="font-semibold text-foreground">
            {{ quoted(props.event?.name ?? '', t) }}
          </strong>
        </template>
      </i18n-t>
    </template>
  </CriticalConfirmDialog>
</template>
