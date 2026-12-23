<script setup lang="ts">
import { computed } from 'vue'

import { useAuthStore } from '@/stores/auth'

import { ShiftCalendar } from '@/components/tasks/shift-calendar'
import type {
  CalendarEvent,
  CalendarTask,
  DateRange,
  ViewMode,
} from '@/components/tasks/shift-calendar'

import type { EventRead, FeedTaskItem } from '@/client/types.gen'

const props = defineProps<{
  tasks: FeedTaskItem[]
  events?: EventRead[]
  loading?: boolean
  calendarViewMode?: ViewMode
  calendarDate?: string
}>()

const emit = defineEmits<{
  navigate: [task: CalendarTask]
  navigateEvent: [event: CalendarEvent]
  'update:dateRange': [range: DateRange]
  'update:calendarViewMode': [mode: ViewMode]
  'update:calendarDate': [date: string]
}>()

const authStore = useAuthStore()

// An event's page is for its organisers; everyone else reads its name.
const calendarEvents = computed<CalendarEvent[]>(() =>
  (props.events ?? []).map((event) => ({ ...event, canOpen: authStore.canManageEvent(event.id) })),
)
</script>

<template>
  <ShiftCalendar
    :tasks="tasks"
    :events="calendarEvents"
    :loading="loading"
    :calendar-view-mode="calendarViewMode"
    :calendar-date="calendarDate"
    @navigate-task="emit('navigate', $event)"
    @navigate-event="emit('navigateEvent', $event)"
    @update:date-range="emit('update:dateRange', $event)"
    @update:calendar-view-mode="emit('update:calendarViewMode', $event)"
    @update:calendar-date="emit('update:calendarDate', $event)"
  />
</template>
