import { describe, expect, it } from 'vitest'

import type { FeedShiftEntry, FeedTaskItem } from '@/client/types.gen'

import { staffingMatcher, tasksByStaffing } from '../staffing'

// Noon in Berlin on July 18th.
const NOW = new Date('2026-07-18T10:00:00Z')
const ZONE = 'Europe/Berlin'

const shift = (date: string, taken: number, start = '14:00:00', end = '16:00:00') =>
  ({
    id: `${date}-${start}`,
    date,
    start_time: start,
    end_time: end,
    max_bookings: 2,
    current_bookings: taken,
  }) as FeedShiftEntry

const task = (shifts: FeedShiftEntry[], status = 'published') =>
  ({
    id: 't',
    status,
    event_timezone: ZONE,
    slot_window_start: '2026-07-18',
    shifts,
  }) as unknown as FeedTaskItem

describe('staffingMatcher', () => {
  const nobody = staffingMatcher({ kind: 'nobody', days: 7 }, ZONE, NOW)
  const short = staffingMatcher({ kind: 'short', days: 7 }, ZONE, NOW)

  it('tells shifts without anyone from shifts short of people', () => {
    expect([0, 1, 2].map((n) => nobody('2026-07-19', shift('', n)))).toEqual([true, false, false])
    expect([0, 1, 2].map((n) => short('2026-07-19', shift('', n)))).toEqual([false, true, false])
  })

  it('reaches as far as the dashboard counts, the last day included', () => {
    expect(nobody('2026-07-25', shift('', 0))).toBe(true)
    expect(nobody('2026-07-26', shift('', 0))).toBe(false)
  })

  it('leaves out what has already ended', () => {
    expect(nobody('2026-07-18', shift('', 0, '09:00:00', '11:00:00'))).toBe(false)
    expect(nobody('2026-07-18', shift('', 0, '11:00:00', '13:00:00'))).toBe(true)
  })
})

describe('tasksByStaffing', () => {
  const filter = { kind: 'nobody', days: 7 } as const

  it('keeps tasks with such a shift and opens each on its first', () => {
    const shown = tasksByStaffing(
      [task([shift('2026-07-23', 0), shift('2026-07-21', 0), shift('2026-07-19', 2)])],
      filter,
      NOW,
    )
    expect(shown.map((t) => t.slot_window_start)).toEqual(['2026-07-21'])
  })

  it('leaves out fully staffed tasks, drafts and tasks without shifts', () => {
    const none = { ...task([]), shifts: undefined } as FeedTaskItem
    const tasks = [task([shift('2026-07-21', 2)]), task([shift('2026-07-21', 0)], 'draft'), none]
    expect(tasksByStaffing(tasks, filter, NOW)).toEqual([])
  })
})
