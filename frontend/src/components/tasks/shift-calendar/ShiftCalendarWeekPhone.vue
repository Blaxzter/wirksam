<script setup lang="ts">
/**
 * The week on a phone: its days below each other, each with its tasks. Seven
 * columns leave about 50 px per day, which is no room for a name.
 */
import { ChevronRight } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import CalendarDayTasks from './CalendarDayTasks.vue'
import type { CalendarDay, CalendarWeek } from './types'
import { dateToStr, isToday } from './types'
import type { DayPlans } from './useCalendarShifts'

defineProps<{
  week: CalendarWeek
  plansOn: (date: string) => DayPlans
}>()

const emit = defineEmits<{
  selectDay: [day: CalendarDay]
}>()

const { t } = useI18n()
const { formatDateLabel } = useFormatters()

const today = dateToStr(new Date())
</script>

<template>
  <div class="space-y-3" data-testid="calendar-week-phone">
    <section v-for="day in week.days" :key="day.dateStr!" class="space-y-1">
      <h2>
        <button
          type="button"
          class="flex min-h-11 w-full items-center gap-2 rounded-lg text-left text-sm font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          :class="isToday(day.date) ? 'text-primary' : ''"
          :aria-current="isToday(day.date) ? 'date' : undefined"
          @click="emit('selectDay', day)"
        >
          {{ formatDateLabel(day.dateStr!) }}
          <span
            v-if="isToday(day.date)"
            class="rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground"
          >
            {{ t('duties.tasks.calendar.today') }}
          </span>
          <!-- A day gone by is one line, so today is not five screens down. -->
          <span v-else-if="day.dateStr! < today" class="font-normal text-muted-foreground">
            {{ t('duties.tasks.quickView.over') }}
          </span>
          <ChevronRight class="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </h2>
      <CalendarDayTasks
        v-if="day.dateStr! >= today"
        :day="plansOn(day.dateStr!)"
        :empty-text="t('duties.tasks.calendar.noShifts')"
      />
    </section>
  </div>
</template>
