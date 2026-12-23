/**
 * What a task's shifts add up to on one day, for the calendar: from when to
 * when, how many are still free, and whether you are on one of them.
 */
import type { FeedShiftEntry } from '@/client/types.gen'
import { shiftEndsAt, shiftHasEnded, shiftHasStarted } from '@/lib/shift-time'

import type { CalendarTask } from './types'

export type DayPlanState =
  /** At least one shift can still be booked. */
  | 'open'
  /** Shifts to come, and every one of them is taken (or yours). */
  | 'full'
  /** Every shift of the day has ended. */
  | 'over'
  /** The task runs over this day without a shift on it. */
  | 'none'
  /** The shifts could not be loaded. */
  | 'unknown'

export interface TaskDayPlan {
  task: CalendarTask
  state: DayPlanState
  /** First start and last end of the day's shifts, HH:MM[:SS]. */
  start: string | null
  end: string | null
  /** Shifts you could still sign up for. */
  open: number
  /** You are on one of the shifts. */
  mine: boolean
}

export function emptyPlan(task: CalendarTask, state: 'none' | 'unknown'): TaskDayPlan {
  return { task, state, start: null, end: null, open: 0, mine: false }
}

function isBookable(task: CalendarTask, date: string, shift: FeedShiftEntry, now: Date): boolean {
  if (shift.is_booked_by_me) return false
  if (shift.max_bookings && (shift.current_bookings ?? 0) >= shift.max_bookings) return false
  // Same rule as the list's chips: a voucher task takes nobody once a shift has begun.
  if ((task.vouchers_per_shift ?? 0) > 0 && !task.can_manage) {
    return !shiftHasStarted(date, shift.start_time, task.event_timezone, now)
  }
  return true
}

export function planTaskDay(
  task: CalendarTask,
  date: string,
  shifts: readonly FeedShiftEntry[],
  now: Date = new Date(),
): TaskDayPlan {
  if (shifts.length === 0) return emptyPlan(task, 'none')
  const zone = task.event_timezone
  const endsAt = (s: FeedShiftEntry) => shiftEndsAt(date, s.start_time, s.end_time, zone).getTime()

  const toCome = shifts.filter((s) => !shiftHasEnded(date, s.start_time, s.end_time, zone, now))
  const open = toCome.filter((s) => isBookable(task, date, s, now)).length
  const starts = shifts.map((s) => s.start_time).filter((s): s is string => !!s)
  const last = shifts.reduce((a, b) => (endsAt(b) > endsAt(a) ? b : a))

  return {
    task,
    state: toCome.length === 0 ? 'over' : open > 0 ? 'open' : 'full',
    start: starts.sort()[0] ?? null,
    end: last.end_time ?? null,
    open,
    mine: shifts.some((s) => s.is_booked_by_me),
  }
}

/** What is still to come first, by its start; then what is over or has no time. */
export function sortPlans(plans: readonly TaskDayPlan[]): TaskDayPlan[] {
  return [...plans].sort(
    (a, b) =>
      Number(a.state === 'over') - Number(b.state === 'over') ||
      (a.start ?? '99').localeCompare(b.start ?? '99') || a.task.name.localeCompare(b.task.name),
  )
}

/** The one mark a day gets in the phone's month grid. */
export function dayMark(plans: readonly TaskDayPlan[]): {
  state: 'open' | 'full' | null
  open: number
  mine: boolean
} {
  const open = plans.reduce((sum, p) => sum + p.open, 0)
  const any = plans.some((p) => p.state === 'full' || p.state === 'over')
  return {
    state: open > 0 ? 'open' : any ? 'full' : null,
    open,
    mine: plans.some((p) => p.mine),
  }
}
