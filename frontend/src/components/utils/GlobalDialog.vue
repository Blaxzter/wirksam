<template>
  <!-- The X, Escape and a tap outside answer the question with "no". Closing the
       dialog without telling the store would leave the caller waiting for ever. -->
  <ResponsiveDialog
    :open="dialogStore.dialog.isOpen"
    @update:open="(open) => !open && dialogStore.close()"
  >
    <ResponsiveDialogContent
      dialog-class="sm:max-w-md"
      priority
      @close-auto-focus="onCloseAutoFocus"
    >
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle class="flex items-center gap-2">
          <component :is="titleIcon" v-if="titleIcon" class="h-5 w-5" :class="titleIconClass" />
          {{ dialogTitle }}
        </ResponsiveDialogTitle>
        <ResponsiveDialogDescription class="text-left">
          {{ dialogStore.dialog.text }}
        </ResponsiveDialogDescription>
      </ResponsiveDialogHeader>

      <ResponsiveDialogFooter>
        <template v-if="dialogStore.dialog.type === 'confirm'">
          <Button
            v-if="dialogStore.dialog.onCancel"
            variant="outline"
            data-testid="btn-dialog-cancel"
            @click="handleCancel"
          >
            {{ cancelText }}
          </Button>
          <Button
            v-if="dialogStore.dialog.onConfirm"
            :variant="dialogStore.dialog.variant"
            data-testid="btn-dialog-confirm"
            @click="handleConfirm"
          >
            {{ confirmText }}
          </Button>
        </template>

        <template v-else>
          <Button
            v-if="dialogStore.dialog.onConfirm"
            :variant="dialogStore.dialog.variant"
            @click="handleConfirm"
          >
            {{ okText }}
          </Button>
        </template>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'

import { AlertCircleIcon, AlertTriangleIcon, InfoIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useDialogStore } from '@/stores/dialog'

import { Button } from '@/components/ui/button'
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'

const { t } = useI18n()
const dialogStore = useDialogStore()

// Computed properties for dynamic content
const dialogTitle = computed(() => {
  const config = dialogStore.dialog
  if (config.title) return config.title

  return t(`common.dialog.${config.type}.title`)
})

const confirmText = computed(() => {
  const config = dialogStore.dialog
  if (config.confirmText) return config.confirmText

  return t('common.dialog.confirm.confirmText')
})

const cancelText = computed(() => {
  const config = dialogStore.dialog
  if (config.cancelText) return config.cancelText

  return t('common.dialog.confirm.cancelText')
})

const okText = computed(() => {
  const config = dialogStore.dialog
  return t(`common.dialog.${config.type}.okText`)
})

const titleIcon = computed(() => {
  const config = dialogStore.dialog

  switch (config.type) {
    case 'alert':
      return config.variant === 'destructive' ? AlertCircleIcon : AlertTriangleIcon
    case 'info':
      return InfoIcon
    default:
      return null
  }
})

const titleIconClass = computed(() => {
  const config = dialogStore.dialog

  switch (config.type) {
    case 'alert':
      return config.variant === 'destructive' ? 'text-destructive' : 'text-yellow-600'
    case 'info':
      return 'text-blue-600'
    default:
      return ''
  }
})

/** The control that had focus when the dialog opened: reka hands focus back to it. */
let opener: Element | null = null

watch(
  () => dialogStore.dialog.isOpen,
  (open) => {
    if (open) opener = document.activeElement
  },
)

function onCloseAutoFocus(event: Event) {
  const instead = dialogStore.dialog.focusInstead
  if (!instead || opener?.isConnected) return
  event.preventDefault()
  instead()
}

// Task handlers
const handleConfirm = async () => {
  const onConfirm = dialogStore.dialog.onConfirm
  if (onConfirm) {
    await onConfirm()
  }
}

const handleCancel = async () => {
  const onCancel = dialogStore.dialog.onCancel
  if (onCancel) {
    await onCancel()
  }
}
</script>
