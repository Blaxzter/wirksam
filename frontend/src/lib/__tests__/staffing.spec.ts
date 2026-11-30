import { describe, expect, it } from 'vitest'

import type { ShiftCandidate } from '@/client/types.gen'
import { candidateReason, durationParts, freeCandidates, needsByColumn } from '@/lib/staffing'

function candidate(over: Partial<ShiftCandidate> = {}): ShiftCandidate {
  return {
    user_id: 'u1',
    event_id: 'e1',
    role: 'member',
    joined_at: '2026-01-01T00:00:00',
    name: 'Anna',
    coverage: 'full',
    open_for_assignment: false,
    busy_with: null,
    may_book: true,
    booked_minutes: 0,
    is_free: true,
    is_booked: false,
    has_pending_request: false,
    ...over,
  }
}

const busy = {
  shift_id: 's2',
  title: 'Kasse',
  date: '2026-06-11',
  start_time: '10:00:00',
  end_time: '12:00:00',
}

describe('candidateReason', () => {
  it('is null for someone who can be asked', () => {
    expect(candidateReason(candidate())).toBeNull()
  })

  it('names the first thing in the way', () => {
    expect(candidateReason(candidate({ is_booked: true, has_pending_request: true }))).toBe(
      'booked',
    )
    expect(candidateReason(candidate({ has_pending_request: true }))).toBe('asked')
    expect(candidateReason(candidate({ busy_with: busy }))).toBe('busy')
    expect(candidateReason(candidate({ may_book: false }))).toBe('team')
  })
})

describe('freeCandidates', () => {
  it('keeps the free ones and those already asked, in order', () => {
    const list = [
      candidate({ user_id: 'a' }),
      candidate({ user_id: 'b', is_free: false, coverage: 'unknown' }),
      candidate({ user_id: 'c', is_free: false, has_pending_request: true, coverage: 'partial' }),
      candidate({ user_id: 'd', is_free: false, busy_with: busy }),
      candidate({ user_id: 'e', is_free: false, is_booked: true }),
      candidate({ user_id: 'f', is_free: false, may_book: false }),
      candidate({ user_id: 'g', is_free: false, has_pending_request: true, coverage: 'none' }),
    ]
    expect(freeCandidates(list).map((c) => c.user_id)).toEqual(['a', 'c'])
  })
})

describe('durationParts', () => {
  it('says minutes below an hour, hours from there', () => {
    expect(durationParts(30)).toEqual({ value: 30, unit: 'min' })
    expect(durationParts(60)).toEqual({ value: 1, unit: 'h' })
    expect(durationParts(90)).toEqual({ value: 1.5, unit: 'h' })
  })
})

describe('needsByColumn', () => {
  const hour = (start: string, needed: number, available: number) => ({ start, needed, available })
  const day = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]

  it('keeps the tightest hour of each day and says whether people are missing', () => {
    const got = needsByColumn(
      [
        hour('2026-06-10T10:00:00', 2, 4),
        hour('2026-06-10T14:00:00', 3, 1),
        hour('2026-06-11T09:00:00', 1, 3),
      ],
      '2026-06-10',
      0,
      3,
      day,
    )
    expect(got.get(0)).toEqual({ worst: hour('2026-06-10T14:00:00', 3, 1), short: true })
    expect(got.get(1)).toEqual({ worst: hour('2026-06-11T09:00:00', 1, 3), short: false })
    expect(got.has(2)).toBe(false)
  })

  it('a shortage stays flagged when a tighter-looking hour comes later', () => {
    const got = needsByColumn(
      [hour('2026-06-10T10:00:00', 2, 1), hour('2026-06-10T11:00:00', 4, 4)],
      '2026-06-10',
      0,
      1,
      day,
    )
    expect(got.get(0)?.short).toBe(true)
    expect(got.get(0)?.worst.start).toBe('2026-06-10T10:00:00')
  })

  it('puts hours after midnight in the evening before, with a late anchor', () => {
    const got = needsByColumn(
      [hour('2026-06-11T01:00:00', 2, 0), hour('2026-06-10T03:00:00', 1, 0)],
      '2026-06-10',
      10,
      2,
      [18, 19, 20, 21, 22, 23, 0, 1],
    )
    // 01:00 on the 11th is the first evening's column; 03:00 on the 10th is
    // before the grid starts.
    expect([...got.keys()]).toEqual([0])
  })

  it('leaves out hours the grid does not show', () => {
    const got = needsByColumn([hour('2026-06-10T06:00:00', 1, 0)], '2026-06-10', 0, 1, day)
    expect(got.size).toBe(0)
  })
  it('records a later shortage without replacing the tighter hour', () => {
    const got = needsByColumn(
      [hour('2026-06-10T10:00:00', 4, 0), hour('2026-06-10T11:00:00', 2, 1)],
      '2026-06-10',
      0,
      1,
      day,
    )
    expect(got.get(0)?.worst.start).toBe('2026-06-10T10:00:00')
    expect(got.get(0)?.short).toBe(true)
  })
})
