/**
 * Small rules for putting available people on shifts, shared by the shift
 * dialog's "Who's free?" list and the dashboard's request cards.
 *
 * See docs/plans/2026-11-29-availability-in-use.md.
 */
import type { ShiftCandidate } from '@/client/types.gen'

/** Why a member cannot simply be asked for a shift, or null if they can. */
export type CandidateReason = 'booked' | 'asked' | 'busy' | 'team' | null

export function candidateReason(c: ShiftCandidate): CandidateReason {
  if (c.is_booked) return 'booked'
  if (c.has_pending_request) return 'asked'
  if (c.busy_with) return 'busy'
  if (!c.may_book) return 'team'
  return null
}

/**
 * The free members, in the server's order (open for assignment first, then
 * the best coverage and the fewest booked hours), plus those already asked,
 * who stay in the list marked as such.
 */
export function freeCandidates(candidates: readonly ShiftCandidate[]): ShiftCandidate[] {
  return candidates.filter(
    (c) =>
      !c.is_booked &&
      c.busy_with == null &&
      c.may_book &&
      (c.is_free || (c.has_pending_request && c.coverage !== 'none')),
  )
}

/** The help call's durations offered, in minutes. */
export const HELP_DURATIONS = [30, 60, 90, 120, 180, 240] as const

/** "30 min", "1 h", "1.5 h" in the reader's locale: a number and a unit key. */
export function durationParts(minutes: number): { value: number; unit: 'min' | 'h' } {
  if (minutes < 60) return { value: minutes, unit: 'min' }
  return { value: Math.round((minutes / 60) * 10) / 10, unit: 'h' }
}

/** One hour with open places, as `GET /events/{id}/staffing-needs` sends it. */
export interface StaffingHour {
  /** Naive wall clock of the event, `YYYY-MM-DDTHH:MM:SS`. */
  start: string
  needed: number
  available: number
}

/** A grid column's demand: its tightest hour, and whether people are missing. */
export interface ColumnNeed {
  /** The hour with the fewest people per open place. */
  worst: StaffingHour
  /** Some hour has more open places than people with time. */
  short: boolean
}

/**
 * Demand per grid column of the availability page, for the hours the grid
 * shows. A column is one event day starting at `anchor` (see
 * `availability-grid.ts`), so an hour after midnight belongs to the evening
 * before when the window runs past midnight.
 */
export function needsByColumn(
  needs: readonly StaffingHour[],
  firstDay: string,
  anchor: number,
  dayCount: number,
  hours: readonly number[],
): Map<number, ColumnNeed> {
  const shown = new Set(hours)
  const first = Date.UTC(
    Number(firstDay.slice(0, 4)),
    Number(firstDay.slice(5, 7)) - 1,
    Number(firstDay.slice(8, 10)),
  )
  const out = new Map<number, ColumnNeed>()
  for (const need of needs) {
    const at = Date.UTC(
      Number(need.start.slice(0, 4)),
      Number(need.start.slice(5, 7)) - 1,
      Number(need.start.slice(8, 10)),
      Number(need.start.slice(11, 13)),
    )
    const abs = Math.round((at - first) / 3_600_000)
    const col = Math.floor((abs - anchor) / 24)
    const hour = ((abs % 24) + 24) % 24
    if (col < 0 || col >= dayCount || !shown.has(hour)) continue
    const ratio = need.available / need.needed
    const current = out.get(col)
    const short = need.available < need.needed
    if (!current || ratio < current.worst.available / current.worst.needed) {
      out.set(col, { worst: need, short: short || !!current?.short })
    } else if (short) {
      current.short = true
    }
  }
  return out
}
