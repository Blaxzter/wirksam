<script setup lang="ts">
import { Lock } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import EventBars from './EventBars.vue'
import TaskBars from './TaskBars.vue'
import type { CalendarDay, CalendarEvent, CalendarTask, CalendarWeek } from './types'
import { LANE_HEIGHT, isMultiDayTask, isToday } from './types'

const { t } = useI18n()
const { formatDateLabel } = useFormatters()

defineProps<{
  week: CalendarWeek
  weekdayNames: string[]
  hoveredEventId: string | null
  hoveredTaskId: string | null
}>()

const emit = defineEmits<{
  navigateTask: [task: CalendarTask]
  navigateEvent: [event: CalendarEvent]
  hoverEvent: [eventId: string | null]
  hoverTask: [eventId: string | null]
  selectDay: [day: CalendarDay]
}>()
</script>

<template>
  <div class="overflow-hidden rounded-lg border">
    <!-- Weekday headers with dates -->
    <div class="grid grid-cols-7 border-b bg-muted/50">
      <div v-for="(day, idx) in week.days" :key="idx" class="py-2 text-center">
        <div class="text-xs font-medium text-muted-foreground">{{ weekdayNames[idx] }}</div>
        <button
          v-if="day.date"
          class="mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold hover:bg-muted transition-colors"
          :class="isToday(day.date) ? 'bg-primary text-primary-foreground hover:bg-primary/80' : ''"
          :aria-label="
            formatDateLabel(day.dateStr!, { weekday: 'long', day: 'numeric', month: 'long' })
          "
          :aria-current="isToday(day.date) ? 'date' : undefined"
          @click="emit('selectDay', day)"
        >
          {{ day.date.getDate() }}
        </button>
      </div>
    </div>

    <!-- Single week row -->
    <div class="relative">
      <!-- Group bars -->
      <EventBars
        :bars="week.groupBars"
        :hovered-event-id="hoveredEventId"
        :top-offset="4"
        @navigate-event="emit('navigateEvent', $event)"
        @hover="emit('hoverEvent', $event)"
      />

      <!-- Task bars (multi-day tasks) -->
      <TaskBars
        :bars="week.eventBars"
        :hovered-task-id="hoveredTaskId"
        :top-offset="4 + week.barLaneCount * LANE_HEIGHT"
        @navigate-task="emit('navigateTask', $event)"
        @hover="emit('hoverTask', $event)"
      />

      <!-- Day columns -->
      <div class="grid grid-cols-7">
        <div
          v-for="(day, dayIdx) in week.days"
          :key="dayIdx"
          class="min-h-[280px] p-2"
          :class="[
            day.date ? (isToday(day.date) ? 'bg-primary/5' : 'bg-background') : 'bg-muted/30',
            dayIdx < 6 ? 'border-r border-border' : '',
          ]"
        >
          <template v-if="day.date">
            <!-- Spacer for event + task bar lanes -->
            <div
              v-if="week.barLaneCount + week.eventBarLaneCount > 0"
              :style="{ height: `${(week.barLaneCount + week.eventBarLaneCount) * LANE_HEIGHT + 4}px` }"
            />

            <!-- All items (no truncation in week view; multi-day tasks shown as bars) -->
            <div class="space-y-1">
              <template
                v-for="task in day.tasks.filter((e) => !isMultiDayTask(e))"
                :key="'we-' + task.id"
              >
                <button
                  class="w-full truncate rounded px-1.5 py-1 text-left text-xs font-medium transition-opacity hover:opacity-75"
                  :class="
                    task.status === 'published'
                      ? 'bg-primary/15 text-primary'
                      : 'bg-muted text-muted-foreground'
                  "
                  @click="emit('navigateTask', task)"
                >
                  <Lock
                    v-if="task.locked_by_team"
                    class="mr-0.5 inline size-3 align-[-2px]"
                    role="img"
                    :aria-label="t('teamLocks.badge.locked', { name: task.team_name ?? '' })"
                  />{{ task.name }}
                </button>
              </template>
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
