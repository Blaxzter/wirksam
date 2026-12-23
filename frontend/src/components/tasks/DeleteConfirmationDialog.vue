<script setup lang="ts">
import { useId } from 'vue'

import { Trash2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import Button from '@/components/ui/button/Button.vue'
import Label from '@/components/ui/label/Label.vue'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'
import { Textarea } from '@/components/ui/textarea'

const open = defineModel<boolean>('open', { required: true })
const reason = defineModel<string>('reason', { default: '' })

/**
 * Asks before a shift, a series or a task is deleted, with room for a reason
 * when people are booked. `title` names what goes ("Delete the shift on Wed,
 * Dec 23?"): with a bin on every row it is the only check against the wrong one.
 */
defineProps<{
  title?: string
  message: string
  /** Bookings that go with it; left out when the page does not know. */
  bookingCount?: number
}>()

const emit = defineEmits<{
  confirm: []
}>()

const { t } = useI18n()
const reasonId = useId()
</script>

<template>
  <ResponsiveDialog v-model:open="open">
    <ResponsiveDialogContent dialog-class="sm:max-w-md">
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle class="flex items-start gap-2 leading-snug">
          <Trash2 class="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ title ?? t('common.dialog.confirm.title') }}</span>
        </ResponsiveDialogTitle>
        <ResponsiveDialogDescription class="text-left">
          {{ message }}
        </ResponsiveDialogDescription>
      </ResponsiveDialogHeader>

      <ResponsiveDialogBody
        v-if="bookingCount === undefined || bookingCount > 0"
        class="space-y-3 pb-2"
      >
        <p
          v-if="bookingCount !== undefined && bookingCount > 0"
          class="text-sm font-medium text-destructive"
        >
          {{ t('duties.deleteDialog.activeBookings', { count: bookingCount }, bookingCount) }}
        </p>
        <p v-else-if="bookingCount === undefined" class="text-sm text-muted-foreground">
          {{ t('duties.deleteDialog.activeBookingsWarning') }}
        </p>
        <div class="space-y-2">
          <Label :for="reasonId">{{ t('duties.deleteDialog.reasonLabel') }}</Label>
          <Textarea
            :id="reasonId"
            v-model="reason"
            :aria-describedby="`${reasonId}-hint`"
            :placeholder="t('duties.deleteDialog.reasonPlaceholder')"
            rows="3"
          />
          <p :id="`${reasonId}-hint`" class="text-xs text-muted-foreground">
            {{ t('duties.deleteDialog.reasonHint') }}
          </p>
        </div>
      </ResponsiveDialogBody>

      <ResponsiveDialogFooter>
        <Button variant="outline" @click="open = false">
          {{ t('common.actions.cancel') }}
        </Button>
        <Button variant="destructive" data-testid="btn-confirm-delete" @click="emit('confirm')">
          {{ t('common.actions.delete') }}
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>
