<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import CalendarDayTasks from './CalendarDayTasks.vue'
import type { CalendarDay, CalendarEvent } from './types'
import type { DayPlans } from './useCalendarShifts'

defineProps<{
  day: CalendarDay
  plans: DayPlans
}>()

const emit = defineEmits<{
  navigateEvent: [event: CalendarEvent]
}>()

const { t } = useI18n()

const EVENT_CLASS =
  'inline-flex min-h-8 items-center rounded-full bg-amber-500/15 px-3 py-1 text-sm font-medium text-amber-800 dark:text-amber-400'
</script>

<template>
  <div class="space-y-4">
    <!-- Active events for this day -->
    <div v-if="day.events.length > 0" class="flex flex-wrap gap-2">
      <template v-for="event in day.events" :key="'dg-' + event.id">
        <button
          v-if="event.canOpen"
          type="button"
          :class="[EVENT_CLASS, 'transition-colors hover:bg-amber-500/25']"
          :aria-label="t('duties.tasks.calendar.openEvent', { name: event.name })"
          @click="emit('navigateEvent', event)"
        >
          {{ event.name }}
        </button>
        <span v-else :class="EVENT_CLASS">{{ event.name }}</span>
      </template>
    </div>

    <CalendarDayTasks :day="plans" show-place :empty-text="t('duties.tasks.calendar.noItems')" />
  </div>
</template>
