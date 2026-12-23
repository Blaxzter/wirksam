import { describe, expect, it } from 'vitest'

import {
  type ScheduleInput,
  clockMinutes,
  endsAfterStart,
  isPeopleCount,
  isScheduleComplete,
} from '@/lib/schedule'

describe('clockMinutes', () => {
  it('reads a time with or without seconds, and nothing else', () => {
    expect(clockMinutes('09:30')).toBe(570)
    expect(clockMinutes('18:00:00')).toBe(1080)
    expect(clockMinutes('')).toBeNull()
    expect(clockMinutes(null)).toBeNull()
  })
})

describe('endsAfterStart', () => {
  it('needs both times, in that order', () => {
    expect(endsAfterStart('10:00', '12:00')).toBe(true)
    expect(endsAfterStart('10:00', '10:00')).toBe(false)
    expect(endsAfterStart('22:00', '02:00')).toBe(false)
    expect(endsAfterStart('10:00', '')).toBe(false)
  })
})

describe('isPeopleCount', () => {
  it('takes whole numbers from one', () => {
    expect(isPeopleCount(1)).toBe(true)
    for (const bad of [0, -2, 1.5, '', '3', NaN, null]) expect(isPeopleCount(bad)).toBe(false)
  })
})

describe('isScheduleComplete', () => {
  const good: ScheduleInput = {
    startTime: '10:00',
    endTime: '18:00',
    shiftMinutes: 60,
    people: 2,
    exceptions: [{ date: '2026-07-18', startTime: '12:00', endTime: '14:00' }],
  }

  it('accepts a complete schedule', () => {
    expect(isScheduleComplete(good)).toBe(true)
  })

  it('refuses what the server would refuse', () => {
    expect(isScheduleComplete({ ...good, endTime: '09:00' })).toBe(false)
    expect(isScheduleComplete({ ...good, shiftMinutes: 0 })).toBe(false)
    expect(isScheduleComplete({ ...good, people: '' })).toBe(false)
    expect(
      isScheduleComplete({
        ...good,
        exceptions: [{ date: '2026-07-18', startTime: '14:00', endTime: '12:00' }],
      }),
    ).toBe(false)
  })

  it('leaves an exception without a day alone, as the plan does', () => {
    const exceptions = [{ date: '', startTime: '', endTime: '' }]
    expect(isScheduleComplete({ ...good, exceptions })).toBe(true)
  })
})
