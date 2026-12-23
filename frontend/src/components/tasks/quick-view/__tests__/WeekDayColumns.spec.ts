// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import i18n from '@/locales/i18n'

import WeekDayColumns from '../WeekDayColumns.vue'
import type { DayShiftEntry } from '../WeekDayColumns.vue'

/** What a chip on the task list says and looks like for each state of its shift. */

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { time_format: 'h24' } }) }))

const shift = (id: string, overrides: Partial<DayShiftEntry> = {}) =>
  ({
    slotId: id,
    startTime: '14:00:00',
    endTime: '16:00:00',
    currentBookings: 1,
    maxBookings: 2,
    isBookedByMe: false,
    ...overrides,
  }) as DayShiftEntry

function mountDay(shifts: DayShiftEntry[], props: Record<string, unknown> = {}) {
  return mount(WeekDayColumns, {
    props: {
      days: [{ date: new Date(2026, 6, 18), dateStr: '2026-07-18', shifts }],
      taskName: 'Grill',
      eventTimezone: 'Europe/Berlin',
      ...props,
    } as never,
    global: { plugins: [i18n] },
  })
}

const chip = (w: ReturnType<typeof mountDay>, id: string) =>
  w.get(`[data-testid="shift-chip-${id}"]`)

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  i18n.global.locale.value = 'en'
  vi.useFakeTimers({ now: new Date('2026-07-18T10:00:00Z'), toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('WeekDayColumns', () => {
  it('names a chip by task, day, time and places', () => {
    const label = chip(mountDay([shift('a')]), 'a').attributes('aria-label')
    expect(label).toBe('Grill, Sat, Jul 18, 14:00 – 16:00, 1 of 2 places taken')
  })

  it('says "Over" for a shift that has ended, however full it was', () => {
    const past = { startTime: '08:00:00', endTime: '10:00:00' }
    const c = chip(mountDay([shift('a', { ...past, currentBookings: 0 })]), 'a')
    expect(c.text()).toContain('Over')
    expect(c.text()).not.toContain('0/2')
    expect(c.attributes('aria-label')).toMatch(/Over$/)
  })

  it('marks your own shift with a tick and in words', () => {
    const c = chip(mountDay([shift('a', { isBookedByMe: true })]), 'a')
    expect(c.find('svg').exists()).toBe(true)
    expect(c.text()).toContain('1/2')
    expect(c.attributes('aria-label')).toContain("You're signed up")
  })

  it('shows only the shifts the filter lets through', () => {
    const w = mountDay([shift('a'), shift('b', { currentBookings: 0 })], {
      shiftFilter: (_: string, s: { current_bookings?: number }) => s.current_bookings === 0,
    })
    expect(w.find('[data-testid="shift-chip-a"]').exists()).toBe(false)
    expect(w.find('[data-testid="shift-chip-b"]').exists()).toBe(true)
  })
})
