<script setup lang="ts">
/**
 * One thing that waits for the organiser, as a link: the count in a tinted
 * square, then the words (the slot, without the count in them). Used by the
 * dashboard's list and by the overview of an event's admin area.
 *
 * The count is 20 px bold, which counts as large text. At 17 px the red and
 * amber numbers on their /10 tints came out just under 4.5:1 in the classic
 * palette and in dark mode; as large text they need 3:1, which every palette
 * clears.
 */
import { ChevronRight } from '@lucide/vue'
import { type RouteLocationRaw, RouterLink } from 'vue-router'

import { type AttentionTone, formatCount } from '@/lib/dashboard'

withDefaults(
  defineProps<{
    to: RouteLocationRaw
    count: number
    tone?: AttentionTone
  }>(),
  { tone: 'neutral' },
)

const TONE_CLASS: Record<AttentionTone, string> = {
  destructive: 'bg-destructive/10 text-destructive',
  // The ring keeps a warm tint from going brown on a dark ground (the same
  // idea as the chips in ShiftBoardConcept.vue).
  warning: 'bg-warning/10 text-warning ring-1 ring-warning/40 ring-inset',
  neutral: 'bg-muted text-foreground',
}
</script>

<template>
  <RouterLink
    :to="to"
    class="flex min-h-[52px] items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
  >
    <span
      data-testid="attention-count"
      class="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-xl px-2 text-xl font-bold tabular-nums"
      :class="TONE_CLASS[tone]"
    >
      {{ formatCount(count) }}
    </span>
    <!-- A real space, so the link reads "2 Shifts …" rather than "2Shifts …". -->
    {{ ' ' }}
    <span class="min-w-0 flex-1 text-sm leading-snug first-letter:uppercase"><slot /></span>
    <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </RouterLink>
</template>
