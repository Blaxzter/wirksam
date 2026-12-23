import type { BookingsTrendPoint } from '@/client/types.gen'

export type TrendGranularity = 'day' | 'month'

/** One bar of the chart; `key` is the day (`YYYY-MM-DD`) or the month (`YYYY-MM`). */
export type TrendBar = { key: string; confirmed: number; cancelled: number }

function nextDay(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0, 10)
}

function nextMonth(key: string): string {
  const [year, month] = key.split('-').map(Number)
  return new Date(Date.UTC(year!, month!, 1)).toISOString().slice(0, 7)
}

/**
 * The bookings per day or month without gaps. The API leaves out days nobody
 * booked; drawn side by side, the days around such a gap would look like
 * neighbours.
 */
export function trendBars(points: BookingsTrendPoint[], granularity: TrendGranularity): TrendBar[] {
  const sums = new Map<string, TrendBar>()
  for (const point of points) {
    const key = granularity === 'day' ? point.date : point.date.slice(0, 7)
    const bar = sums.get(key) ?? { key, confirmed: 0, cancelled: 0 }
    bar.confirmed += point.confirmed
    bar.cancelled += point.cancelled
    sums.set(key, bar)
  }
  const keys = [...sums.keys()].sort()
  const last = keys.at(-1)
  if (!last) return []
  const next = granularity === 'day' ? nextDay : nextMonth
  const bars: TrendBar[] = []
  for (let key = keys[0]!; key <= last; key = next(key)) {
    bars.push(sums.get(key) ?? { key, confirmed: 0, cancelled: 0 })
  }
  return bars
}
