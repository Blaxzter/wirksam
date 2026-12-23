/**
 * The list behind the organiser's "needs your attention" lines: the shifts of
 * the coming days that nobody is on, or that are short of people. It narrows
 * the feed's shifts by the rule the dashboard counts with: published tasks,
 * from today to today + days, without the shifts that have already ended.
 */
import type { StaffingFilter } from '@/stores/eventFilters'

import type { FeedShiftEntry, FeedTaskItem } from '@/client/types.gen'
import { addDays } from '@/lib/availability-grid'
import { shiftHasEnded, wallClockIn } from '@/lib/shift-time'

export type ShiftFilter = (date: string, shift: StaffedShift) => boolean

interface StaffedShift {
  start_time?: string | null
  end_time?: string | null
  current_bookings?: number
  max_bookings?: number
}

/** Which of a task's shifts the filter keeps. */
export function staffingMatcher(
  filter: StaffingFilter,
  zone: string | null | undefined,
  now: Date = new Date(),
): ShiftFilter {
  const until = addDays(wallClockIn(zone, now).date, filter.days)
  return (date, shift) => {
    const taken = shift.current_bookings ?? 0
    const fits =
      filter.kind === 'nobody' ? taken === 0 : taken > 0 && taken < (shift.max_bookings ?? 0)
    return (
      fits && date <= until && !shiftHasEnded(date, shift.start_time, shift.end_time, zone, now)
    )
  }
}

/** The tasks with such a shift, each opening on the day of its first one. */
export function tasksByStaffing(
  tasks: readonly FeedTaskItem[],
  filter: StaffingFilter,
  now: Date = new Date(),
): FeedTaskItem[] {
  return tasks.flatMap((task) => {
    if (task.status !== 'published') return []
    const matches = staffingMatcher(filter, task.event_timezone, now)
    const first = (task.shifts ?? [])
      .filter((s: FeedShiftEntry) => matches(s.date, s))
      .map((s) => s.date)
      .sort()[0]
    return first ? [{ ...task, slot_window_start: first }] : []
  })
}
