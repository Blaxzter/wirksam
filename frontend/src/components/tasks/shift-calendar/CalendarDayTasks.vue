<script setup lang="ts">
/**
 * One day's tasks as a list: the day view, and the phone's week and month.
 * Each row says when, and what is left to sign up for.
 */
import { Check, ChevronRight, Lock, MapPin } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import { useFormatters } from '@/composables/useFormatters'

import Badge from '@/components/ui/badge/Badge.vue'
import Skeleton from '@/components/ui/skeleton/Skeleton.vue'

import { statusVariant } from '@/lib/status'

import type { TaskDayPlan } from './day-plan'
import type { DayPlans } from './useCalendarShifts'

defineProps<{
  day: DayPlans
  /** Where the task is, on a line of its own. */
  showPlace?: boolean
  emptyText: string
}>()

const { t } = useI18n()
const { formatTimeRange } = useFormatters()

function stateText(plan: TaskDayPlan): string | null {
  switch (plan.state) {
    case 'open':
      return t('duties.tasks.quickView.openShifts', { count: plan.open }, plan.open)
    case 'full':
      return t('duties.tasks.quickView.allTaken')
    case 'over':
      return t('duties.tasks.quickView.over')
    case 'none':
      return t('duties.tasks.calendar.noShifts')
    default:
      return null
  }
}
</script>

<template>
  <div v-if="!day.ready" class="space-y-2" aria-busy="true">
    <span class="sr-only">{{ t('common.states.loading') }}</span>
    <Skeleton v-for="n in 2" :key="n" class="h-[62px] rounded-lg" />
  </div>

  <p v-else-if="day.plans.length === 0" class="text-sm text-muted-foreground">
    {{ emptyText }}
  </p>

  <ul v-else class="space-y-2" data-testid="calendar-day-tasks">
    <li
      v-for="plan in day.plans"
      :key="plan.task.id"
      class="relative flex items-center gap-3 rounded-lg border bg-card p-3 text-card-foreground transition-colors hover:bg-muted/50"
      :data-testid="`calendar-task-${plan.task.id}`"
    >
      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <RouterLink
            :to="{ name: 'task-detail', params: { eventId: plan.task.id } }"
            class="min-w-0 leading-snug font-medium break-words outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
          >
            {{ plan.task.name }}
          </RouterLink>
          <Badge
            v-if="plan.task.team_name && plan.task.locked_by_team"
            variant="secondary"
            class="max-w-full"
          >
            <Lock aria-hidden="true" />
            <span class="truncate">
              {{ t('teamLocks.badge.only', { name: plan.task.team_name }) }}
            </span>
          </Badge>
          <!-- Everyone else only ever sees published tasks, so the word says nothing. -->
          <Badge
            v-if="plan.task.status && plan.task.status !== 'published'"
            :variant="statusVariant(plan.task.status)"
          >
            {{ t(`duties.tasks.statuses.${plan.task.status}`) }}
          </Badge>
        </div>

        <p class="flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
          <span v-if="plan.start || plan.end" class="text-muted-foreground tabular-nums">
            {{ formatTimeRange(plan.start, plan.end) }}
          </span>
          <span
            v-if="plan.mine"
            class="inline-flex items-center gap-1 font-medium text-green-800 dark:text-green-300"
          >
            <Check class="size-3.5 shrink-0" aria-hidden="true" />
            {{ t('duties.tasks.calendar.mine') }}
          </span>
          <span
            v-if="stateText(plan)"
            :class="plan.state === 'open' ? 'font-medium text-primary' : 'text-muted-foreground'"
          >
            {{ stateText(plan) }}
          </span>
        </p>

        <p
          v-if="showPlace && plan.task.location"
          class="flex items-center gap-1 text-xs text-muted-foreground"
        >
          <MapPin class="size-3 shrink-0" aria-hidden="true" />
          <span class="truncate">{{ plan.task.location }}</span>
        </p>
      </div>
      <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </li>
  </ul>
</template>
