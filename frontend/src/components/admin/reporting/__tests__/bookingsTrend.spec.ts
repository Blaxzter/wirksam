import { describe, expect, it } from 'vitest'

import { trendBars } from '@/components/admin/reporting/bookingsTrend'

const point = (date: string, confirmed: number, cancelled = 0) => ({ date, confirmed, cancelled })

describe('trendBars', () => {
  it('has nothing to draw without bookings', () => {
    expect(trendBars([], 'day')).toEqual([])
  })

  it('fills the days nobody booked, over the turn of a year', () => {
    expect(trendBars([point('2026-12-30', 3), point('2027-01-02', 1, 2)], 'day')).toEqual([
      { key: '2026-12-30', confirmed: 3, cancelled: 0 },
      { key: '2026-12-31', confirmed: 0, cancelled: 0 },
      { key: '2027-01-01', confirmed: 0, cancelled: 0 },
      { key: '2027-01-02', confirmed: 1, cancelled: 2 },
    ])
  })

  it('adds up a month and fills an empty one', () => {
    const points = [point('2026-11-03', 2, 1), point('2026-11-30', 5), point('2027-01-01', 4)]
    expect(trendBars(points, 'month')).toEqual([
      { key: '2026-11', confirmed: 7, cancelled: 1 },
      { key: '2026-12', confirmed: 0, cancelled: 0 },
      { key: '2027-01', confirmed: 4, cancelled: 0 },
    ])
  })
})
