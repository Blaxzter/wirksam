<script setup lang="ts">
import { Lock } from '@lucide/vue'

import {
  ResponsiveDialogDescription,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'

/**
 * The header of every critical superadmin confirmation: the lock, the title
 * and what is about to happen. `CriticalConfirmDialog`, the last step of
 * `AssignOwnerDialog` and `DeleteUserDialog` all use it, so they look alike.
 */
const props = defineProps<{ title: string }>()

defineSlots<{
  /** What is about to happen, with names in `<strong>`; left out when empty. */
  description?: () => unknown
}>()
</script>

<template>
  <ResponsiveDialogHeader>
    <div class="flex items-start gap-3">
      <span
        class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive"
        aria-hidden="true"
      >
        <Lock class="size-[18px]" />
      </span>
      <div class="min-w-0 space-y-1">
        <ResponsiveDialogTitle>{{ props.title }}</ResponsiveDialogTitle>
        <ResponsiveDialogDescription v-if="$slots.description">
          <slot name="description" />
        </ResponsiveDialogDescription>
      </div>
    </div>
  </ResponsiveDialogHeader>
</template>
