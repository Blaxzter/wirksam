<script setup lang="ts">
/**
 * How many accounts there are, by state. On phones all numbers share one card
 * and one row, so the list below starts on the first screen; from `sm` on each
 * has a tile of its own. The columns are equal, but never narrower than their
 * longest word, so that all five still fit next to each other at 320 px.
 */
import { computed } from 'vue'

import { type LucideIcon, UserCheck, UserLock, UserRoundX, UserX, Users } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  total: number
  active: number
  pending: number
  rejected: number
  suspended: number
  /** Show the approval-queue numbers (pending, rejected). */
  showQueue: boolean
}>()

const { t } = useI18n()

interface Tile {
  key: string
  label: string
  value: number
  icon: LucideIcon
}

const tiles = computed<Tile[]>(() => [
  { key: 'total', label: t('admin.users.statsTotal'), value: props.total, icon: Users },
  { key: 'active', label: t('admin.users.active'), value: props.active, icon: UserCheck },
  ...(props.showQueue
    ? [
        { key: 'pending', label: t('admin.users.pending'), value: props.pending, icon: UserX },
        {
          key: 'rejected',
          label: t('admin.users.rejected'),
          value: props.rejected,
          icon: UserRoundX,
        },
      ]
    : []),
  { key: 'suspended', label: t('admin.users.suspended'), value: props.suspended, icon: UserLock },
])
</script>

<template>
  <ul
    data-testid="section-stats"
    class="flex divide-x rounded-xl border bg-card py-3 text-card-foreground shadow-sm sm:grid sm:grid-cols-3 sm:gap-3 sm:divide-x-0 sm:rounded-none sm:border-0 sm:bg-transparent sm:py-0 sm:shadow-none"
    :class="showQueue ? 'lg:grid-cols-5' : undefined"
  >
    <li
      v-for="tile in tiles"
      :key="tile.key"
      :data-testid="`stat-${tile.key}`"
      class="flex flex-1 flex-col-reverse justify-end gap-0.5 px-1 text-center max-[379px]:px-0.5 sm:min-w-0 sm:flex-col sm:justify-start sm:gap-1.5 sm:rounded-xl sm:border sm:bg-card sm:p-4 sm:text-left sm:shadow-sm"
    >
      <span
        class="flex items-center justify-center gap-2 text-xs text-muted-foreground max-[379px]:text-[11px] sm:justify-between sm:text-sm"
      >
        {{ tile.label }}
        <component :is="tile.icon" class="hidden size-4 shrink-0 sm:block" aria-hidden="true" />
      </span>
      <span class="text-xl leading-tight font-bold tabular-nums sm:text-3xl">
        {{ tile.value }}
      </span>
    </li>
  </ul>
</template>
