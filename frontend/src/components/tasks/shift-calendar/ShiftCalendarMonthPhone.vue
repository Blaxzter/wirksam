<script setup lang="ts">
/**
 * The month on a phone: a small grid that marks where something is free or
 * yours, and under it the tasks of the day you tap. A cell is too small for
 * names, so nothing is written in it.
 */
import { computed } from 'vue'

import { Check } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import CalendarDayTasks from './CalendarDayTasks.vue'
import { dayMark } from './day-plan'
import type { CalendarDay, CalendarWeek } from './types'
import { isToday } from './types'
import type { DayPlans } from './useCalendarShifts'

const props = defineProps<{
  weeks: CalendarWeek[]
  weekdayNames: string[]
  /** The day whose tasks are listed, YYYY-MM-DD. */
  selected: string
  plansOn: (date: string) => DayPlans
}>()

const emit = defineEmits<{
  selectDay: [day: CalendarDay]
}>()

const { t } = useI18n()
const { formatDateLabel } = useFormatters()

const cells = computed(() =>
  props.weeks.flatMap((week) =>
    week.days.map((day) => ({
      day,
      mark: day.dateStr ? dayMark(props.plansOn(day.dateStr).plans) : null,
    })),
  ),
)

const eventNames = computed(() => [
  ...new Set(props.weeks.flatMap((w) => w.days.flatMap((d) => d.events.map((e) => e.name)))),
])

function dayLabel(cell: (typeof cells.value)[number]): string {
  const { day, mark } = cell
  return [
    formatDateLabel(day.dateStr!, { weekday: 'long', day: 'numeric', month: 'long' }),
    mark?.mine ? t('duties.tasks.calendar.mine') : null,
    mark?.state === 'open'
      ? t('duties.tasks.quickView.openShifts', { count: mark.open }, mark.open)
      : mark?.state === 'full'
        ? t('duties.tasks.calendar.nothingFree')
        : null,
  ]
    .filter(Boolean)
    .join(', ')
}
</script>

<template>
  <div class="space-y-3" data-testid="calendar-month-phone">
    <div>
      <div class="grid grid-cols-7" aria-hidden="true">
        <div
          v-for="name in weekdayNames"
          :key="name"
          class="py-1.5 text-center text-xs font-medium text-muted-foreground"
        >
          {{ name }}
        </div>
      </div>
      <div class="grid grid-cols-7 gap-1">
        <template v-for="(cell, i) in cells" :key="cell.day.dateStr ?? `empty-${i}`">
          <span v-if="!cell.day.date" />
          <button
            v-else
            type="button"
            class="flex h-12 flex-col items-center justify-center gap-0.5 rounded-lg text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            :class="[
              cell.day.dateStr === selected
                ? 'bg-primary font-semibold text-primary-foreground'
                : cell.day.events.length > 0
                  ? 'bg-amber-500/10'
                  : '',
              cell.day.dateStr !== selected && isToday(cell.day.date)
                ? 'font-bold text-primary ring-1 ring-primary ring-inset'
                : '',
            ]"
            :aria-label="dayLabel(cell)"
            :aria-pressed="cell.day.dateStr === selected"
            :aria-current="isToday(cell.day.date) ? 'date' : undefined"
            :data-testid="`calendar-day-${cell.day.dateStr}`"
            @click="emit('selectDay', cell.day)"
          >
            {{ cell.day.date.getDate() }}
            <span class="flex h-3 items-center gap-1">
              <span
                v-if="cell.mark?.state"
                class="size-2 rounded-full border"
                :class="[
                  cell.day.dateStr === selected
                    ? 'border-primary-foreground'
                    : cell.mark.state === 'open'
                      ? 'border-primary'
                      : 'border-muted-foreground',
                  cell.mark.state === 'open' &&
                    (cell.day.dateStr === selected ? 'bg-primary-foreground' : 'bg-primary'),
                ]"
              />
              <Check
                v-if="cell.mark?.mine"
                class="size-3"
                :class="
                  cell.day.dateStr === selected ? '' : 'text-green-800 dark:text-green-300'
                "
                :stroke-width="3"
              />
            </span>
          </button>
        </template>
      </div>
      <!-- The marks, spelled out; each day's button says the same in words. -->
      <div
        class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
        aria-hidden="true"
      >
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full border border-primary bg-primary" />
          {{ t('duties.tasks.calendar.legendOpen') }}
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full border border-muted-foreground" />
          {{ t('duties.tasks.calendar.nothingFree') }}
        </span>
        <span class="inline-flex items-center gap-1.5">
          <Check class="size-3 text-green-800 dark:text-green-300" :stroke-width="3" />
          {{ t('duties.tasks.calendar.mine') }}
        </span>
        <span
          v-for="name in eventNames"
          :key="name"
          class="inline-flex min-w-0 items-center gap-1.5"
        >
          <span class="size-3 shrink-0 rounded-sm bg-amber-500/25" />
          <span class="truncate">{{ name }}</span>
        </span>
      </div>
    </div>

    <section class="space-y-2">
      <h2 class="text-sm font-semibold">
        {{ formatDateLabel(selected, { weekday: 'long', day: 'numeric', month: 'long' }) }}
      </h2>
      <CalendarDayTasks
        :day="plansOn(selected)"
        show-place
        :empty-text="t('duties.tasks.calendar.noShifts')"
      />
    </section>
  </div>
</template>
