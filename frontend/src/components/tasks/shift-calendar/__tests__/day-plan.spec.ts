import { describe, expect, it } from 'vitest'

import type { FeedShiftEntry } from '@/client/types.gen'

import { dayMark, emptyPlan, planTaskDay, sortPlans } from '../day-plan'
import type { CalendarTask } from '../types'

const DAY = '2026-07-18'
// Noon in Berlin.
const NOW = new Date('2026-07-18T10:00:00Z')

const task = (overrides: Partial<CalendarTask> = {}) =>
  ({ id: 't', name: 'Grill', event_timezone: 'Europe/Berlin', ...overrides }) as CalendarTask

const shift = (start: string, end: string, overrides: Partial<FeedShiftEntry> = {}) =>
  ({
    id: start,
    date: DAY,
    start_time: `${start}:00`,
    end_time: `${end}:00`,
    max_bookings: 2,
    current_bookings: 0,
    ...overrides,
  }) as FeedShiftEntry

const plan = (shifts: FeedShiftEntry[], t = task()) => planTaskDay(t, DAY, shifts, NOW)

describe('planTaskDay', () => {
  it('spans the first start to the last end, past midnight included', () => {
    const p = plan([shift('22:00', '02:00'), shift('18:00', '22:00')])
    expect([p.start, p.end, p.state, p.open]).toEqual(['18:00:00', '02:00:00', 'open', 2])
  })

  it('counts only what you can still take', () => {
    const p = plan([
      shift('08:00', '10:00'),
      shift('13:00', '14:00', { current_bookings: 2 }),
      shift('14:00', '15:00', { is_booked_by_me: true }),
      shift('15:00', '16:00'),
    ])
    expect(p).toMatchObject({ state: 'open', open: 1, mine: true })
  })

  it('tells taken from over from no shift at all', () => {
    expect(plan([shift('13:00', '14:00', { current_bookings: 2 })]).state).toBe('full')
    expect(plan([shift('08:00', '10:00')]).state).toBe('over')
    expect(plan([]).state).toBe('none')
  })

  it('takes nobody on a voucher shift that has begun, except for organisers', () => {
    const running = [shift('11:00', '13:00')]
    expect(plan(running, task({ vouchers_per_shift: 1 })).state).toBe('full')
    expect(plan(running, task({ vouchers_per_shift: 1, can_manage: true })).state).toBe('open')
  })
})

describe('sortPlans', () => {
  it('puts what is over last and the rest by start, then name', () => {
    const p = (name: string, state: 'open' | 'over', start: string | null) => ({
      ...emptyPlan(task({ name }), 'none'),
      state,
      start,
    })
    const sorted = sortPlans([
      p('D', 'over', '08:00:00'),
      p('C', 'open', null),
      p('B', 'open', '14:00:00'),
      p('A', 'open', '14:00:00'),
    ])
    expect(sorted.map((x) => x.task.name)).toEqual(['A', 'B', 'C', 'D'])
  })
})

describe('dayMark', () => {
  it('says free as soon as one task has room', () => {
    const full = plan([shift('13:00', '14:00', { current_bookings: 2, is_booked_by_me: true })])
    const open = plan([shift('13:00', '14:00')])
    expect(dayMark([full, open])).toEqual({ state: 'open', open: 1, mine: true })
    expect(dayMark([full])).toEqual({ state: 'full', open: 0, mine: true })
    expect(dayMark([emptyPlan(task(), 'none')])).toEqual({ state: null, open: 0, mine: false })
  })
})
