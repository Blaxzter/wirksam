import { computed, ref, watch } from 'vue'

import { defineStore } from 'pinia'

export type ViewMode = 'list' | 'box' | 'calendar'
export type FocusMode = 'today' | 'first-available'

/** Shifts of the next `days` days with nobody on them, or with places left beside someone. */
export interface StaffingFilter {
  kind: 'nobody' | 'short'
  days: number
}

const STORAGE_KEY = 'wirksam:tasks:filters'

interface PersistedFilters {
  viewMode: ViewMode
  focusMode: FocusMode
  myBookingsOnly: boolean
  bookableOnly: boolean
  dateFrom: string | null // YYYY-MM-DD or null (= today)
  dateTo: string | null // YYYY-MM-DD or null (= no upper bound)
}

function loadFromStorage(): Partial<PersistedFilters> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export const useTaskFiltersStore = defineStore('eventFilters', () => {
  const saved = loadFromStorage()

  const searchQuery = ref('')
  const viewMode = ref<ViewMode>(saved.viewMode ?? 'list')
  const focusMode = ref<FocusMode>(saved.focusMode ?? 'today')
  const myBookingsOnly = ref(saved.myBookingsOnly ?? false)
  /**
   * Hide full shift chips on the cards. Not persisted, like `locationId`: it
   * lives in the URL (`?hide_full=true`), so a reload keeps it, while going to
   * Tasks from the navigation starts without it (`TasksView` sets it from the
   * query on every mount, present or not). Saved, one click on the
   * dashboard's "find a shift" link turned it on for good.
   */
  const hideFullShifts = ref(false)
  /**
   * The organiser's "17 shifts have nobody yet", from the dashboard. In the URL
   * only, like `hideFullShifts`, and it applies to the list view.
   */
  const staffing = ref<StaffingFilter | null>(null)
  /** Leave out tasks reserved for a team the user is not in. Off by default. */
  const bookableOnly = ref(saved.bookableOnly ?? false)
  /** Custom start date for task filtering. null = today (default). */
  const dateFrom = ref<string | null>(saved.dateFrom ?? null)
  /** Custom end date for task filtering. null = no upper bound. */
  const dateTo = ref<string | null>(saved.dateTo ?? null)
  /**
   * Only tasks at this location. Not persisted: a location belongs to one
   * event, so a remembered id would silently empty the feed of the next one.
   */
  const locationId = ref<string | null>(null)
  // The event `locationId` belongs to; `undefined` until first told.
  let locationEventId: string | null | undefined = undefined

  // Persist filter state to localStorage
  const persistable = computed<PersistedFilters>(() => ({
    viewMode: viewMode.value,
    focusMode: focusMode.value,
    myBookingsOnly: myBookingsOnly.value,
    bookableOnly: bookableOnly.value,
    dateFrom: dateFrom.value,
    dateTo: dateTo.value,
  }))

  watch(persistable, (v) => localStorage.setItem(STORAGE_KEY, JSON.stringify(v)), { deep: true })

  /** Whether a custom (non-default) date range is active. */
  const hasCustomDateRange = computed(() => dateFrom.value !== null || dateTo.value !== null)

  /**
   * Number of active content filters, for the filter button's badge. The search
   * text is not one of them: it stands in its own field, not in the menu. Nor
   * is a filter on single shifts outside the list, which is all that shows them.
   */
  const activeFilterCount = computed(() => {
    const isList = viewMode.value === 'list'
    let count = 0
    if (myBookingsOnly.value) count++
    if (isList && hideFullShifts.value) count++
    if (bookableOnly.value) count++
    if (hasCustomDateRange.value) count++
    if (locationId.value) count++
    if (isList && staffing.value) count++
    return count
  })

  /** Something narrows the feed, so an empty one may only look empty. */
  const isNarrowed = computed(() => activeFilterCount.value > 0 || !!searchQuery.value.trim())

  function resetFilters() {
    searchQuery.value = ''
    myBookingsOnly.value = false
    hideFullShifts.value = false
    bookableOnly.value = false
    dateFrom.value = null
    dateTo.value = null
    locationId.value = null
    staffing.value = null
  }

  /**
   * Tell the store which event the feed shows. Switching to another event
   * drops the location filter; the first call only records the event, so a
   * location seeded from the URL survives page load.
   */
  function setLocationEvent(eventId: string | null) {
    if (locationEventId !== undefined && locationEventId !== eventId) locationId.value = null
    locationEventId = eventId
  }

  function clearDateRange() {
    dateFrom.value = null
    dateTo.value = null
  }

  return {
    searchQuery,
    viewMode,
    focusMode,
    myBookingsOnly,
    hideFullShifts,
    staffing,
    bookableOnly,
    dateFrom,
    dateTo,
    locationId,
    hasCustomDateRange,
    activeFilterCount,
    isNarrowed,
    resetFilters,
    setLocationEvent,
    clearDateRange,
  }
})
