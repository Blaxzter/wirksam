<script setup lang="ts">
import { Lock } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import EventBars from './EventBars.vue'
import TaskBars from './TaskBars.vue'
import type { CalendarDay, CalendarEvent, CalendarTask, CalendarWeek } from './types'
import { LANE_HEIGHT, isMultiDayTask, isToday } from './types'

defineProps<{
  weeks: CalendarWeek[]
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

const { t } = useI18n()
const { formatDateLabel } = useFormatters()

const singleDayTasks = (day: CalendarDay) => day.tasks.filter((e) => !isMultiDayTask(e))
</script>

<template>
  <div class="overflow-hidden rounded-lg border">
    <!-- Weekday headers -->
    <div class="grid grid-cols-7 border-b bg-muted/50">
      <div
        v-for="name in weekdayNames"
        :key="name"
        class="py-2 text-center text-xs font-medium text-muted-foreground"
      >
        {{ name }}
      </div>
    </div>

    <!-- Week rows -->
    <div
      v-for="(week, weekIdx) in weeks"
      :key="weekIdx"
      class="relative"
      :class="weekIdx > 0 ? 'border-t border-border' : ''"
    >
      <!-- Group bars overlay -->
      <EventBars
        :bars="week.groupBars"
        :hovered-event-id="hoveredEventId"
        :top-offset="28"
        @navigate-event="emit('navigateEvent', $event)"
        @hover="emit('hoverEvent', $event)"
      />

      <!-- Task bars overlay (multi-day tasks) -->
      <TaskBars
        :bars="week.eventBars"
        :hovered-task-id="hoveredTaskId"
        :top-offset="28 + week.barLaneCount * LANE_HEIGHT"
        @navigate-task="emit('navigateTask', $event)"
        @hover="emit('hoverTask', $event)"
      />

      <!-- Day cells -->
      <div class="grid grid-cols-7">
        <div
          v-for="(day, dayIdx) in week.days"
          :key="dayIdx"
          class="min-h-[100px] p-1.5"
          :class="[
            day.date ? 'bg-background' : 'bg-muted/30',
            dayIdx < 6 ? 'border-r border-border' : '',
          ]"
        >
          <template v-if="day.date">
            <!-- Day number (clickable → day view) -->
            <button
              class="mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium hover:bg-muted transition-colors cursor-pointer"
              :class="
                isToday(day.date)
                  ? 'bg-primary text-primary-foreground hover:bg-primary/80'
                  : 'text-muted-foreground'
              "
              :aria-label="
                formatDateLabel(day.dateStr!, { weekday: 'long', day: 'numeric', month: 'long' })
              "
              :aria-current="isToday(day.date) ? 'date' : undefined"
              @click="emit('selectDay', day)"
            >
              {{ day.date.getDate() }}
            </button>

            <!-- Spacer for event + task bar lanes -->
            <div
              v-if="week.barLaneCount + week.eventBarLaneCount > 0"
              :style="{ height: `${(week.barLaneCount + week.eventBarLaneCount) * LANE_HEIGHT}px` }"
            />

            <!-- Single-day tasks; the others are bars -->
            <div class="space-y-0.5">
              <button
                v-for="task in singleDayTasks(day).slice(0, 3)"
                :key="'e-' + task.id"
                type="button"
                class="min-h-6 w-full cursor-pointer truncate rounded px-1 py-0.5 text-left text-xs font-medium transition-opacity hover:opacity-75"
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

              <button
                v-if="singleDayTasks(day).length > 3"
                type="button"
                class="min-h-6 w-full rounded px-1 text-left text-xs text-muted-foreground hover:bg-muted"
                @click="emit('selectDay', day)"
              >
                +{{ singleDayTasks(day).length - 3 }}
                {{ t('duties.tasks.calendar.more') }}
              </button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
