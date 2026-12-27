<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import {
  Calendar,
  CalendarClock,
  CalendarSearch,
  Grid2x2,
  List,
  Plus,
  Printer,
  Search,
  X,
} from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { type LocationQuery, RouterLink, useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import { useAuthStore } from '@/stores/auth'
import { type StaffingFilter, useTaskFiltersStore } from '@/stores/eventFilters'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import Button from '@/components/ui/button/Button.vue'
import Input from '@/components/ui/input/Input.vue'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

import StickyPageBar from '@/components/layout/StickyPageBar.vue'
import DeleteConfirmationDialog from '@/components/tasks/DeleteConfirmationDialog.vue'
import ShiftDetailDialog from '@/components/tasks/ShiftDetailDialog.vue'
import TaskCalendarView from '@/components/tasks/TaskCalendarView.vue'
import TaskFilterMenu from '@/components/tasks/TaskFilterMenu.vue'
import TaskListView from '@/components/tasks/TaskListView.vue'
import TasksEmptyState from '@/components/tasks/TasksEmptyState.vue'
import { TaskQuickView } from '@/components/tasks/quick-view'
import { tasksByStaffing } from '@/components/tasks/quick-view/staffing'
import type { DateRange } from '@/components/tasks/shift-calendar'
import HintTooltip from '@/components/utils/HintTooltip.vue'

import type { EventRead, FeedTaskItem, TaskFeedResponse } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { manageRoute } from '@/lib/areas'
import { focusHeading } from '@/lib/utils'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const filters = useTaskFiltersStore()
const { get, delete: del } = useAuthenticatedClient()

// ── URL ↔ filter sync ──

const VIEW_MODES = ['list', 'box', 'calendar'] as const
const FOCUS_MODES = ['today', 'first-available'] as const
const CAL_VIEW_MODES = ['month', 'week', 'day'] as const
type CalViewMode = (typeof CAL_VIEW_MODES)[number]

// Calendar internal state (synced to URL)
const calViewMode = ref<CalViewMode | undefined>(undefined)
const calDate = ref<string | undefined>(undefined)

/** The dashboard's "17 shifts have nobody yet": `?staffing=nobody&days=7`. */
function readStaffing(q: LocationQuery): StaffingFilter | null {
  const kind = q.staffing
  if (kind !== 'nobody' && kind !== 'short') return null
  const days = Number(q.days)
  // The feed reaches 31 days ahead, five of which the last strip needs.
  return { kind, days: Number.isInteger(days) && days > 0 && days <= 26 ? days : 7 }
}

// On mount: seed store from URL query params (URL wins over localStorage)
function readUrlIntoStore() {
  const q = route.query
  if (q.view && VIEW_MODES.includes(q.view as (typeof VIEW_MODES)[number]))
    filters.viewMode = q.view as (typeof VIEW_MODES)[number]
  if (q.focus && FOCUS_MODES.includes(q.focus as (typeof FOCUS_MODES)[number]))
    filters.focusMode = q.focus as (typeof FOCUS_MODES)[number]
  if (q.search !== undefined) filters.searchQuery = String(q.search)
  if (q.my_bookings !== undefined) filters.myBookingsOnly = q.my_bookings === 'true'
  // The URL is the only place this one lives: the store outlasts the page, so
  // without it "Tasks" in the navigation kept the dashboard's "find a shift"
  // filter on, while the address bar said plain /tasks.
  filters.hideFullShifts = q.hide_full === 'true'
  filters.staffing = readStaffing(q)
  if (q.bookable !== undefined) filters.bookableOnly = q.bookable === 'true'
  if (q.date_from && /^\d{4}-\d{2}-\d{2}$/.test(String(q.date_from)))
    filters.dateFrom = String(q.date_from)
  if (q.date_to && /^\d{4}-\d{2}-\d{2}$/.test(String(q.date_to))) filters.dateTo = String(q.date_to)
  if (q.location && typeof q.location === 'string') filters.locationId = q.location
  if (q.cal_view && CAL_VIEW_MODES.includes(q.cal_view as CalViewMode))
    calViewMode.value = q.cal_view as CalViewMode
  if (q.cal_date && /^\d{4}-\d{2}-\d{2}$/.test(String(q.cal_date)))
    calDate.value = String(q.cal_date)
}
readUrlIntoStore()

// A location filter only makes sense within one event; switching drops it.
watch(
  () => authStore.selectedEventId,
  (id) => filters.setLocationEvent(id),
  { immediate: true },
)

/**
 * A new task starts in the event this list shows, so the form can offer that
 * event's teams and people in charge from its first step.
 */
const openCreateTask = () =>
  router.push({
    name: 'task-create',
    query: authStore.selectedEventId ? { eventId: authStore.selectedEventId } : {},
  })

// Mirror store → URL (replace, not push, to avoid polluting history)
const urlQuery = computed(() => {
  const q: Record<string, string> = {}
  if (filters.viewMode !== 'list') q.view = filters.viewMode
  if (filters.focusMode !== 'today') q.focus = filters.focusMode
  if (filters.searchQuery.trim()) q.search = filters.searchQuery.trim()
  if (filters.myBookingsOnly) q.my_bookings = 'true'
  if (filters.hideFullShifts) q.hide_full = 'true'
  if (filters.staffing) {
    q.staffing = filters.staffing.kind
    q.days = String(filters.staffing.days)
  }
  if (filters.bookableOnly) q.bookable = 'true'
  if (filters.dateFrom) q.date_from = filters.dateFrom
  if (filters.dateTo) q.date_to = filters.dateTo
  if (filters.locationId) q.location = filters.locationId
  // Calendar-specific params (only when in calendar view)
  if (filters.viewMode === 'calendar') {
    if (calViewMode.value && calViewMode.value !== 'month') q.cal_view = calViewMode.value
    if (calDate.value) q.cal_date = calDate.value
  }
  return q
})

let mirroring = 0
watch(urlQuery, async (q) => {
  mirroring += 1
  await router.replace({ query: q }).catch(() => {})
  mirroring -= 1
})

// The other way round: a link to this page from this page ("Tasks" in the
// navigation, a filtered one), where nothing mounts again to read it.
watch(
  () => route.query,
  () => {
    if (route.name === 'tasks' && !mirroring) readUrlIntoStore()
  },
  { flush: 'sync' },
)

// ── Data ──

const feedItems = ref<FeedTaskItem[]>([])
const events = ref<EventRead[]>([])
const loading = ref(false)
const calendarRange = ref<DateRange | null>(null)

// Shift detail dialog state
const showShiftDialog = ref(false)
const selectedShiftId = ref<string | null>(null)
const selectedShiftTaskName = ref<string | null>(null)
/** The clicked shift's task, for the rules on booking a voucher shift once it has begun. */
const selectedShiftTask = ref<FeedTaskItem | null>(null)

// Delete dialog state
const showDeleteDialog = ref(false)
const deleteReason = ref('')
const deleteTarget = ref<FeedTaskItem | null>(null)

/** Days of shifts to load per task: what the list shows, or what its filter looks through. */
function feedDays(): number {
  // The cards name no single shift, only what is open over the whole task.
  if (filters.viewMode === 'box') return 1
  return filters.staffing ? filters.staffing.days + 5 : 5
}

let lastLoad = 0

const loadTasks = async () => {
  // The calendar says which dates it shows as soon as it is there.
  if (filters.viewMode === 'calendar' && !calendarRange.value) return
  // Paging quickly must not end on the answer for the page before.
  const id = ++lastLoad
  loading.value = true
  try {
    const query: Record<string, unknown> = {
      // Cards take the list's feed: only that one says what is still open.
      view: filters.viewMode === 'calendar' ? 'calendar' : 'list',
      days: feedDays(),
      focus_mode: filters.focusMode === 'first-available' ? 'first_available' : 'today',
      limit: 100,
    }
    if (filters.myBookingsOnly) query.my_bookings = true
    if (filters.bookableOnly) query.bookable_only = true
    if (filters.dateFrom) query.date_from = filters.dateFrom
    if (filters.dateTo) query.date_to = filters.dateTo
    if (filters.searchQuery.trim()) query.search = filters.searchQuery.trim()
    if (filters.locationId) query.location_id = filters.locationId

    // Calendar view: scope to visible date range (overrides dateFrom)
    if (filters.viewMode === 'calendar' && calendarRange.value) {
      query.date_from = calendarRange.value.from
      query.date_to = calendarRange.value.to
    }

    const feedRes = await get<{ data: TaskFeedResponse }>({ url: '/tasks/feed', query })
    if (id !== lastLoad) return
    feedItems.value = feedRes.data.items
    events.value = authStore.selectedEvent ? [authStore.selectedEvent] : []
  } catch (error) {
    if (id === lastLoad) toastApiError(error)
  } finally {
    if (id === lastLoad) loading.value = false
  }
}

const listStaffing = computed(() => (filters.viewMode === 'list' ? filters.staffing : null))
const shownTasks = computed(() =>
  listStaffing.value ? tasksByStaffing(feedItems.value, listStaffing.value) : feedItems.value,
)

const heading = useTemplateRef<HTMLElement>('heading')
const searchField = useTemplateRef<HTMLElement>('searchField')
/** The button that cleared goes with what it cleared, so focus moves to the search. */
function focusSearch() {
  searchField.value?.querySelector('input')?.focus()
}
function clearSearch() {
  filters.searchQuery = ''
  focusSearch()
}
function clearAll() {
  filters.resetFilters()
  focusSearch()
}
function clearStaffing() {
  filters.staffing = null
  focusSearch()
}

// Debounced search
let searchTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => filters.searchQuery,
  () => {
    if (searchTimer) clearTimeout(searchTimer)
    searchTimer = setTimeout(() => loadTasks(), 300)
  },
)
onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

// Re-fetch when these change
watch(
  () => [
    filters.myBookingsOnly,
    filters.bookableOnly,
    filters.viewMode,
    filters.focusMode,
    filters.dateFrom,
    filters.dateTo,
    filters.locationId,
    filters.staffing,
  ],
  () => loadTasks(),
)

const handleDelete = (task: FeedTaskItem) => {
  deleteTarget.value = task
  deleteReason.value = ''
  showDeleteDialog.value = true
}

const confirmDeleteTask = async () => {
  if (!deleteTarget.value) return
  showDeleteDialog.value = false
  try {
    const query: Record<string, string> = {}
    if (deleteReason.value.trim()) query.cancellation_reason = deleteReason.value.trim()
    await del({ url: `/tasks/${deleteTarget.value.id}`, query })
    toast.success(t('duties.tasks.deleted'))
    await loadTasks()
    // The bin that had focus went with its task.
    focusHeading(heading.value)
  } catch (error) {
    toastApiError(error)
  }
}

const handleClickShift = (slotId: string, task: FeedTaskItem) => {
  selectedShiftId.value = slotId
  selectedShiftTaskName.value = task.name
  selectedShiftTask.value = task
  showShiftDialog.value = true
}

const navigateToTask = (task: { id: string }) => {
  router.push({ name: 'task-detail', params: { eventId: task.id } })
}

const navigateToEvent = (event: { id: string }) => {
  if (authStore.canManageEvent(event.id)) {
    router.push(manageRoute(event.id))
  }
}

const handleCalendarDateRange = (range: DateRange) => {
  const changed = calendarRange.value?.from !== range.from || calendarRange.value?.to !== range.to
  calendarRange.value = range
  if (changed && filters.viewMode === 'calendar') loadTasks()
}

onMounted(loadTasks)
</script>

<template>
  <div class="mx-auto max-w-7xl space-y-6">
    <!-- Header -->
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="space-y-2">
        <h1 ref="heading" data-testid="page-heading" class="text-2xl sm:text-3xl font-bold">
          {{ t('duties.tasks.title') }}
        </h1>
        <p class="text-muted-foreground">{{ t('duties.tasks.subtitle') }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <!-- Focus Mode Toggle. On phones the choice is in the filter menu, in words.
             Styled on `aria-pressed`: the tooltip around an item overwrites its `data-state`. -->
        <TooltipProvider v-if="filters.viewMode === 'list'">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            class="max-sm:hidden"
            :aria-label="t('duties.tasks.filters.daysShown')"
            :model-value="filters.focusMode"
            @update:model-value="(v) => v && (filters.focusMode = v as typeof filters.focusMode)"
          >
            <Tooltip>
              <TooltipTrigger as-child>
                <ToggleGroupItem
                  value="today"
                  class="aria-pressed:bg-primary/15 aria-pressed:text-primary"
                  data-testid="btn-focus-today"
                  :aria-label="t('duties.tasks.focusMode.today')"
                >
                  <CalendarClock class="h-4 w-4" />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>
                {{ t('duties.tasks.focusMode.today') }}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger as-child>
                <ToggleGroupItem
                  value="first-available"
                  class="aria-pressed:bg-primary/15 aria-pressed:text-primary"
                  data-testid="btn-focus-first-available"
                  :aria-label="t('duties.tasks.focusMode.firstAvailable')"
                >
                  <CalendarSearch class="h-4 w-4" />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>
                {{ t('duties.tasks.focusMode.firstAvailable') }}
              </TooltipContent>
            </Tooltip>
          </ToggleGroup>
        </TooltipProvider>

        <!-- View Toggle -->
        <Tabs v-model="filters.viewMode">
          <TabsList :aria-label="t('duties.tasks.views.label')">
            <TabsTrigger value="list" data-testid="btn-view-list">
              <List class="h-4 w-4" />
              <span class="sr-only sm:not-sr-only">{{ t('duties.tasks.views.list') }}</span>
            </TabsTrigger>
            <TabsTrigger value="box" data-testid="btn-view-cards">
              <Grid2x2 class="h-4 w-4" />
              <span class="sr-only sm:not-sr-only">{{ t('duties.tasks.views.box') }}</span>
            </TabsTrigger>
            <TabsTrigger value="calendar" data-testid="btn-view-calendar">
              <Calendar class="h-4 w-4" />
              <span class="sr-only sm:not-sr-only">{{ t('duties.tasks.views.calendar') }}</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <!-- The whole event's sheets. A task's own sheet is on the task's page. -->
        <HintTooltip v-if="authStore.canManageEvent(authStore.selectedEventId)" :label="t('print.printEvent')">
          <Button
            as-child
            variant="outline"
            size="icon"
            data-testid="btn-print-event"
            :aria-label="t('print.printEvent')"
          >
            <RouterLink :to="{ name: 'event-print' }">
              <Printer class="h-4 w-4" />
            </RouterLink>
          </Button>
        </HintTooltip>

        <Button
          v-if="authStore.isManager"
          data-testid="btn-create-task"
          class="max-xl:hidden"
          @click="openCreateTask"
        >
          <Plus class="mr-2 h-4 w-4" />
          {{ t('duties.tasks.create') }}
        </Button>
      </div>
    </div>

    <!-- Search & Filter (hidden for calendar — it has its own navigation).
         Pinned under the top bar, so narrowing a long board needs no trip back up. -->
    <StickyPageBar
      v-if="filters.viewMode !== 'calendar'"
      data-testid="task-board-filters"
      class="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:gap-x-2"
    >
      <div ref="searchField" class="relative min-w-40 flex-1">
        <Search
          class="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          v-model="filters.searchQuery"
          data-testid="input-search"
          :aria-label="t('duties.tasks.search')"
          :placeholder="t('common.actions.search')"
          class="px-10"
        />
        <button
          v-if="filters.searchQuery"
          type="button"
          class="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          :aria-label="t('duties.tasks.clearSearch')"
          data-testid="btn-clear-search"
          @click="clearSearch"
        >
          <X class="size-4" />
        </button>
      </div>
      <TaskFilterMenu />
      <div v-if="listStaffing" class="flex basis-full">
        <button
          type="button"
          class="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-primary/50 bg-primary/10 px-3 py-1 text-left text-sm font-medium text-primary outline-none hover:bg-primary/15 focus-visible:ring-[3px] focus-visible:ring-ring/50 max-sm:min-h-11"
          data-testid="chip-staffing"
          @click="clearStaffing"
        >
          {{
            t(`duties.tasks.filters.staffing.${listStaffing.kind}`, { days: listStaffing.days })
          }}
          <X class="size-4 shrink-0" aria-hidden="true" />
          <span class="sr-only">{{ t('duties.tasks.filters.remove') }}</span>
        </button>
      </div>
    </StickyPageBar>

    <!-- The calendar is there from the start: it says which dates to load. -->
    <TaskCalendarView
      v-if="filters.viewMode === 'calendar'"
      :tasks="feedItems"
      :events="events"
      :loading="loading"
      :calendar-view-mode="calViewMode"
      :calendar-date="calDate"
      @navigate="navigateToTask"
      @navigate-event="navigateToEvent"
      @update:date-range="handleCalendarDateRange"
      @update:calendar-view-mode="calViewMode = $event"
      @update:calendar-date="calDate = $event"
    />

    <!-- Loading (only shown on initial load, not when a filter loads again) -->
    <div
      v-else-if="loading && feedItems.length === 0"
      class="py-12 text-center text-muted-foreground"
    >
      {{ t('common.states.loading') }}
    </div>

    <TasksEmptyState
      v-else-if="shownTasks.length === 0"
      :narrowed="filters.isNarrowed"
      :search="filters.searchQuery"
      :can-create="authStore.isManager"
      @clear="clearAll"
      @create="openCreateTask"
    />

    <TaskQuickView
      v-else-if="filters.viewMode === 'list'"
      :tasks="shownTasks"
      :hide-full-shifts="filters.hideFullShifts"
      :staffing="listStaffing"
      @delete="handleDelete"
      @click-shift="handleClickShift"
      @team-joined="loadTasks"
    />
    <TaskListView v-else :tasks="shownTasks" @delete="handleDelete" @team-joined="loadTasks" />

    <!-- Shift Detail Dialog -->
    <ShiftDetailDialog
      :shift-id="selectedShiftId"
      :task-name="selectedShiftTaskName"
      :vouchers-per-shift="selectedShiftTask?.vouchers_per_shift ?? 0"
      :can-manage-task="selectedShiftTask?.can_manage ?? false"
      :managers="selectedShiftTask?.managers"
      :open="showShiftDialog"
      @update:open="showShiftDialog = $event"
      @booking-updated="loadTasks"
      @team-joined="loadTasks"
    />

    <!-- Delete Task Dialog -->
    <DeleteConfirmationDialog
      v-model:open="showDeleteDialog"
      v-model:reason="deleteReason"
      :title="deleteTarget ? t('duties.tasks.deleteTitle', { name: deleteTarget.name }) : undefined"
      :message="t('duties.tasks.deleteConfirm')"
      @confirm="confirmDeleteTask"
    />

    <!-- Mobile FAB: create task -->
    <Button
      v-if="authStore.isManager"
      size="icon"
      class="xl:hidden fixed bottom-24 md:bottom-6 right-6 z-40 h-14 w-14 rounded-full shadow-lg"
      data-testid="fab-create-task"
      :aria-label="t('duties.tasks.create')"
      @click="openCreateTask"
    >
      <Plus class="size-7" :stroke-width="2.5" />
    </Button>
  </div>
</template>
