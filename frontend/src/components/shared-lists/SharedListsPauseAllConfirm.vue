<script setup lang="ts">
/**
 * The emergency stop, asked first: pause every open list of the event at once.
 * Ticking "people in charge cannot reopen them" also turns sharing off for
 * them, so nobody can undo the stop list by list.
 *
 * A bottom sheet on a phone, where it is opened from the toolbar's menu, and a
 * dialog from there up.
 */
import { ref, watch } from 'vue'

import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useSharedListsStore } from '@/stores/sharedLists'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'

import { toastApiError } from '@/lib/api-errors'

const props = defineProps<{
  /** How many lists are open now. */
  count: number
}>()

const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const store = useSharedListsStore()

const lockManagers = ref(false)
const running = ref(false)

watch(open, (now) => {
  if (now) lockManagers.value = false
})

async function pauseAll() {
  if (running.value) return
  running.value = true
  try {
    const result = await store.pauseAll(lockManagers.value)
    const paused = result.changed.length
    toast.success(t('sharedLists.toasts.pausedAll', { count: paused }, paused))
    if (result.skipped.length > 0) {
      const skipped = result.skipped.length
      toast.warning(t('sharedLists.toasts.bulkSkipped', { count: skipped }, skipped))
    }
    open.value = false
  } catch (error) {
    toastApiError(error)
  } finally {
    running.value = false
  }
}
</script>

<template>
  <ResponsiveDialog v-model:open="open">
    <ResponsiveDialogContent
      dialog-class="sm:max-w-md"
      data-testid="shared-lists-pause-all-confirm"
    >
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle class="text-lg font-bold">
          {{ t('sharedLists.pauseAll.title', { count: props.count }, props.count) }}
        </ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          {{ t('sharedLists.pauseAll.text') }}
        </ResponsiveDialogDescription>
      </ResponsiveDialogHeader>

      <ResponsiveDialogBody class="pb-3 text-sm">
        <label class="flex cursor-pointer items-start gap-2.5">
          <Checkbox
            class="mt-0.5"
            :model-value="lockManagers"
            data-testid="shared-lists-pause-all-lock"
            @update:model-value="(value) => (lockManagers = value === true)"
          />
          <span class="grid gap-0.5">
            <span class="font-medium">{{ t('sharedLists.pauseAll.lockManagers') }}</span>
            <span class="text-xs text-muted-foreground">
              {{ t('sharedLists.pauseAll.lockManagersHint') }}
            </span>
          </span>
        </label>
      </ResponsiveDialogBody>

      <ResponsiveDialogFooter>
        <Button variant="outline" @click="open = false">
          {{ t('common.actions.cancel') }}
        </Button>
        <!-- aria-disabled while it runs, so a refusal leaves focus where it was. -->
        <Button
          variant="destructive"
          class="aria-disabled:opacity-50"
          :aria-disabled="running || undefined"
          data-testid="shared-lists-pause-all-confirm-button"
          @click="pauseAll"
        >
          {{ t('sharedLists.pauseAll.confirm') }}
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>
