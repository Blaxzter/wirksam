<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock, List } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import Button from '@/components/ui/button/Button.vue'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

import ScrollRow from '@/components/utils/ScrollRow.vue'

import ShiftCalendarDay from './ShiftCalendarDay.vue'
import ShiftCalendarMonth from './ShiftCalendarMonth.vue'
import ShiftCalendarMonthPhone from './ShiftCalendarMonthPhone.vue'
import ShiftCalendarWeek from './ShiftCalendarWeek.vue'
import ShiftCalendarWeekPhone from './ShiftCalendarWeekPhone.vue'
import type {
  CalendarDay as CalendarDayType,
  CalendarEvent,
  CalendarTask,
  CalendarWeek,
  DateRange,
  ViewMode,
} from './types'
import { EMPTY_DAY, computeEventBars, computeTaskBars, dateToStr } from './types'
import { useCalendarShifts } from './useCalendarShifts'

const props = withDefaults(
  defineProps<{
    tasks?: CalendarTask[]
    events?: CalendarEvent[]
    /** The tasks for the dates on screen are on their way. */
    loading?: boolean
    calendarViewMode?: ViewMode
    calendarDate?: string // YYYY-MM-DD, controls the focused date
  }>(),
  {
    tasks: () => [],
    events: () => [],
    loading: false,
    calendarViewMode: 'month',
    calendarDate: undefined,
  },
)

const emit = defineEmits<{
  navigateTask: [task: CalendarTask]
  navigateEvent: [event: CalendarEvent]
  'update:dateRange': [range: DateRange]
  'update:calendarViewMode': [mode: ViewMode]
  'update:calendarDate': [date: string]
}>()

const { t, locale } = useI18n()

// Tailwind's `sm`: below it a day column is too narrow for a name, so month
// and week are other components there rather than the same ones with parts hidden.
const isPhone = useMediaQuery('(max-width: 639px)')

const viewMode = ref<ViewMode>(props.calendarViewMode)
const calendarDate = ref(
  props.calendarDate ? new Date(props.calendarDate + 'T00:00:00') : new Date(),
)
const hoveredEventId = ref<string | null>(null)
const hoveredTaskId = ref<string | null>(null)

// ── Helpers ──

const weekdayNames = computed(() => {
  const fmt = new Intl.DateTimeFormat(locale.value, { weekday: 'short' })
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, i + 1)))
})

function buildDay(date: Date): CalendarDayType {
  const dateStr = dateToStr(date)
  return {
    date,
    dateStr,
    tasks: props.tasks.filter((e) => e.start_date <= dateStr && e.end_date >= dateStr),
    events: props.events.filter((g) => g.start_date <= dateStr && g.end_date >= dateStr),
  }
}

function getWeekStart(d: Date): Date {
  const copy = new Date(d)
  const dow = copy.getDay()
  const diff = dow === 0 ? 6 : dow - 1
  copy.setDate(copy.getDate() - diff)
  return new Date(copy.getFullYear(), copy.getMonth(), copy.getDate())
}

// ── Month view data ──

const calendarWeeks = computed<CalendarWeek[]>(() => {
  const year = calendarDate.value.getFullYear()
  const month = calendarDate.value.getMonth()
  const lastDay = new Date(year, month + 1, 0)

  const firstDow = new Date(year, month, 1).getDay()
  const startDow = firstDow === 0 ? 6 : firstDow - 1

  const allDays: CalendarDayType[] = []
  for (let i = 0; i < startDow; i++) allDays.push(EMPTY_DAY)
  for (let d = 1; d <= lastDay.getDate(); d++) allDays.push(buildDay(new Date(year, month, d)))
  while (allDays.length % 7 !== 0) allDays.push(EMPTY_DAY)

  const weeks: CalendarWeek[] = []
  for (let i = 0; i < allDays.length; i += 7) {
    const days = allDays.slice(i, i + 7)
    const groupBars = computeEventBars(days)
    const eventBars = computeTaskBars(days)
    weeks.push({
      days,
      groupBars,
      eventBars,
      barLaneCount: groupBars.length,
      eventBarLaneCount: eventBars.length,
    })
  }
  return weeks
})

// ── Week view data ──

const currentWeek = computed<CalendarWeek>(() => {
  const start = getWeekStart(calendarDate.value)
  const days: CalendarDayType[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    days.push(buildDay(d))
  }
  const groupBars = computeEventBars(days)
  const eventBars = computeTaskBars(days)
  return {
    days,
    groupBars,
    eventBars,
    barLaneCount: groupBars.length,
    eventBarLaneCount: eventBars.length,
  }
})

// ── Day view data ──

const currentDay = computed<CalendarDayType>(() => buildDay(calendarDate.value))

// ── Navigation ──

const headerTitle = computed(() => {
  const d = calendarDate.value
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale.value, options)

  // Between the two arrows a phone has room for the short form only.
  const width = isPhone.value ? 'short' : 'long'
  if (viewMode.value === 'month') return format({ month: width, year: 'numeric' }).format(d)

  const start = viewMode.value === 'week' ? getWeekStart(d) : d
  const end = new Date(start)
  if (viewMode.value === 'week') end.setDate(start.getDate() + 6)
  const thisYear = new Date().getFullYear()
  const year =
    !isPhone.value || (start.getFullYear() !== thisYear && end.getFullYear() !== thisYear)
      ? 'numeric'
      : undefined
  if (viewMode.value === 'week') {
    const range = format({ day: 'numeric', month: 'short', year })
    // `formatRange` writes both years over New Year, asked for or not, and a
    // phone has no room for them.
    if (isPhone.value && start.getFullYear() !== end.getFullYear()) {
      const day = format({ day: 'numeric', month: 'short' })
      return `${day.format(start)} – ${day.format(end)}`
    }
    return range.formatRange(start, end)
  }
  return format({ weekday: width, day: 'numeric', month: width, year }).format(d)
})

/** `date` moved to another month, on its last day where that month is shorter. */
function inMonth(date: Date, year: number, month: number): Date {
  const lastDay = new Date(year, month + 1, 0).getDate()
  return new Date(year, month, Math.min(date.getDate(), lastDay))
}

function navigate(step: 1 | -1) {
  const d = calendarDate.value
  if (viewMode.value === 'month') {
    calendarDate.value = inMonth(d, d.getFullYear(), d.getMonth() + step)
    return
  }
  const next = new Date(d)
  next.setDate(d.getDate() + step * (viewMode.value === 'week' ? 7 : 1))
  calendarDate.value = next
}

const goToToday = () => {
  calendarDate.value = new Date()
}

// ── Month picker ──

const pickerOpen = ref(false)
const activeMonthBtn = ref<HTMLElement | null>(null)

const monthNamesShort = computed(() => {
  const fmt = new Intl.DateTimeFormat(locale.value, { month: 'short' })
  return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(2024, i, 1)))
})

type MonthPickerEntry =
  | { kind: 'year'; key: string; year: number }
  | {
      kind: 'month'
      key: string
      year: number
      month: number
      label: string
      isActive: boolean
    }

const monthPickerItems = computed<MonthPickerEntry[]>(() => {
  const activeYear = calendarDate.value.getFullYear()
  const activeMonth = calendarDate.value.getMonth()
  const startYear = activeYear - 3
  const endYear = activeYear + 3
  const entries: MonthPickerEntry[] = []
  for (let y = startYear; y <= endYear; y++) {
    entries.push({ kind: 'year', key: `y-${y}`, year: y })
    for (let m = 0; m < 12; m++) {
      entries.push({
        kind: 'month',
        key: `m-${y}-${m}`,
        year: y,
        month: m,
        label: monthNamesShort.value[m] ?? '',
        isActive: y === activeYear && m === activeMonth,
      })
    }
  }
  return entries
})

const selectMonth = (year: number, month: number) => {
  calendarDate.value = inMonth(calendarDate.value, year, month)
  pickerOpen.value = false
}

watch(pickerOpen, async (open) => {
  if (!open) return
  await nextTick()
  activeMonthBtn.value?.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' })
})

const goToDay = (day: CalendarDayType) => {
  if (!day.date) return
  calendarDate.value = new Date(day.date)
  viewMode.value = 'day'
}

/** On a phone the month lists the tapped day under its grid instead of leaving. */
const selectInMonth = (day: CalendarDayType) => {
  if (day.date) calendarDate.value = new Date(day.date)
}

// ── Visible date range (emitted for parent to fetch data) ──

const visibleRange = computed<DateRange>(() => {
  const d = calendarDate.value
  if (viewMode.value === 'month') {
    const year = d.getFullYear()
    const month = d.getMonth()
    return {
      from: dateToStr(new Date(year, month, 1)),
      to: dateToStr(new Date(year, month + 1, 0)),
    }
  }
  if (viewMode.value === 'week') {
    const start = getWeekStart(d)
    const end = new Date(start)
    end.setDate(start.getDate() + 6)
    return { from: dateToStr(start), to: dateToStr(end) }
  }
  // day
  const ds = dateToStr(d)
  return { from: ds, to: ds }
})

const { plansOn } = useCalendarShifts({
  tasks: () => props.tasks,
  range: () => visibleRange.value,
  loading: () => props.loading,
  enabled: () => isPhone.value || viewMode.value === 'day',
})

watch(visibleRange, (range) => emit('update:dateRange', range), { immediate: true })

// Emit internal state changes so parent can mirror to URL
watch(viewMode, (mode) => emit('update:calendarViewMode', mode))
watch(calendarDate, (d) => emit('update:calendarDate', dateToStr(d)))
</script>

<template>
  <!-- Header: view mode + navigation -->
  <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
    <!-- View mode switcher -->
    <Tabs v-model="viewMode" class="w-full sm:w-auto">
      <TabsList class="grid w-full grid-cols-3 sm:w-auto sm:inline-flex">
        <TabsTrigger value="month">
          <CalendarDays class="h-4 w-4" />
          {{ t('duties.tasks.calendar.views.month') }}
        </TabsTrigger>
        <TabsTrigger value="week">
          <List class="h-4 w-4" />
          {{ t('duties.tasks.calendar.views.week') }}
        </TabsTrigger>
        <TabsTrigger value="day">
          <Clock class="h-4 w-4" />
          {{ t('duties.tasks.calendar.views.day') }}
        </TabsTrigger>
      </TabsList>
    </Tabs>

    <!-- Date navigation -->
    <div class="flex items-center gap-1.5 sm:gap-2">
      <Button variant="outline" size="sm" class="h-11 px-2.5 sm:h-8 sm:px-3" @click="goToToday">
        {{ t('duties.tasks.calendar.today') }}
      </Button>
      <Button
        variant="outline"
        size="icon"
        class="h-11 w-10 shrink-0 sm:size-8"
        :aria-label="t('duties.tasks.calendar.previous')"
        data-testid="btn-calendar-previous"
        @click="navigate(-1)"
      >
        <ChevronLeft class="h-4 w-4" />
      </Button>
      <Button
        variant="outline"
        size="sm"
        class="h-11 min-w-0 flex-1 justify-between gap-1 px-2 sm:h-8 sm:min-w-[160px] sm:flex-none sm:gap-2 sm:px-3"
        :aria-expanded="pickerOpen"
        data-testid="btn-calendar-date"
        @click="pickerOpen = !pickerOpen"
      >
        <span class="truncate" aria-live="polite">{{ headerTitle }}</span>
        <ChevronDown
          class="h-4 w-4 shrink-0 transition-transform duration-200"
          :class="pickerOpen ? 'rotate-180' : ''"
        />
      </Button>
      <Button
        variant="outline"
        size="icon"
        class="h-11 w-10 shrink-0 sm:size-8"
        :aria-label="t('duties.tasks.calendar.next')"
        data-testid="btn-calendar-next"
        @click="navigate(1)"
      >
        <ChevronRight class="h-4 w-4" />
      </Button>
    </div>
  </div>

  <!-- Inline month picker -->
  <ScrollRow
    v-if="pickerOpen"
    class="rounded-md border bg-muted/30 p-2"
    content-class="items-center gap-2"
  >
    <template v-for="entry in monthPickerItems" :key="entry.key">
      <div
        v-if="entry.kind === 'year'"
        class="shrink-0 px-1 text-xs font-semibold text-muted-foreground"
      >
        {{ entry.year }}
      </div>
      <button
        v-else
        :ref="
          (el) => {
            if (entry.isActive) activeMonthBtn = el as HTMLElement
          }
        "
        type="button"
        class="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition-all"
        :class="
          entry.isActive
            ? 'bg-primary text-primary-foreground shadow-sm'
            : 'bg-background text-muted-foreground hover:bg-background/80'
        "
        @click="selectMonth(entry.year, entry.month)"
      >
        {{ entry.label }}
      </button>
    </template>
  </ScrollRow>

  <!-- View components -->
  <ShiftCalendarMonthPhone
    v-if="viewMode === 'month' && isPhone"
    :weeks="calendarWeeks"
    :weekday-names="weekdayNames"
    :selected="dateToStr(calendarDate)"
    :plans-on="plansOn"
    @select-day="selectInMonth"
  />

  <ShiftCalendarMonth
    v-else-if="viewMode === 'month'"
    :weeks="calendarWeeks"
    :weekday-names="weekdayNames"
    :hovered-event-id="hoveredEventId"
    :hovered-task-id="hoveredTaskId"
    @navigate-task="emit('navigateTask', $event)"
    @navigate-event="emit('navigateEvent', $event)"
    @hover-event="hoveredEventId = $event"
    @hover-task="hoveredTaskId = $event"
    @select-day="goToDay"
  />

  <ShiftCalendarWeekPhone
    v-else-if="viewMode === 'week' && isPhone"
    :week="currentWeek"
    :plans-on="plansOn"
    @select-day="goToDay"
  />

  <ShiftCalendarWeek
    v-else-if="viewMode === 'week'"
    :week="currentWeek"
    :weekday-names="weekdayNames"
    :hovered-event-id="hoveredEventId"
    :hovered-task-id="hoveredTaskId"
    @navigate-task="emit('navigateTask', $event)"
    @navigate-event="emit('navigateEvent', $event)"
    @hover-event="hoveredEventId = $event"
    @hover-task="hoveredTaskId = $event"
    @select-day="goToDay"
  />

  <ShiftCalendarDay
    v-else
    :day="currentDay"
    :plans="plansOn(currentDay.dateStr!, { includeEmpty: true })"
    @navigate-event="emit('navigateEvent', $event)"
  />
</template>
