// @vitest-environment jsdom
import { RouterLinkStub, flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import i18n from '@/locales/i18n'

import ShiftCalendar from '../ShiftCalendar.vue'
import type { CalendarEvent, CalendarTask } from '../types'

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { time_format: 'h24' } }) }))

const task = {
  id: 't1',
  name: 'Grill',
  start_date: '2026-07-18',
  end_date: '2026-07-20',
  status: 'published',
  total_shifts: 1,
  event_timezone: 'Europe/Berlin',
} as CalendarTask

const event = (canOpen: boolean) =>
  ({
    id: 'e1',
    name: 'Festival',
    start_date: '2026-07-18',
    end_date: '2026-07-20',
    canOpen,
  }) as CalendarEvent

function phone(isPhone: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: isPhone,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

async function mountCalendar(props: Record<string, unknown>) {
  const w = mount(ShiftCalendar, {
    props: { tasks: [task], events: [event(false)], calendarDate: '2026-07-18', ...props } as never,
    global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } },
  })
  await flushPromises()
  return w
}

const title = (w: Awaited<ReturnType<typeof mountCalendar>>) =>
  w.get('[data-testid="btn-calendar-date"]').text()

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.useFakeTimers({ now: new Date('2026-07-18T06:00:00Z'), toFake: ['Date'] })
  api.get.mockResolvedValue({
    data: {
      shifts: [
        {
          id: 's1',
          date: '2026-07-19',
          start_time: '10:00:00',
          end_time: '12:00:00',
          max_bookings: 2,
          current_bookings: 1,
        },
      ],
    },
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ShiftCalendar on a phone', () => {
  beforeEach(() => phone(true))

  it('marks the days of the month and lists the one tapped', async () => {
    const w = await mountCalendar({ calendarViewMode: 'month' })
    const day = w.get('[data-testid="calendar-day-2026-07-19"]')
    expect(day.attributes('aria-label')).toBe('Sunday, July 19, 1 open shift')
    expect(w.find('[data-testid="calendar-task-t1"]').exists()).toBe(false)

    await day.trigger('click')
    expect(day.attributes('aria-pressed')).toBe('true')
    expect(w.get('[data-testid="calendar-task-t1"]').text()).toContain('10:00 – 12:00')
    expect(w.getComponent(RouterLinkStub).props('to')).toEqual({
      name: 'task-detail',
      params: { eventId: 't1' },
    })
  })

  it('writes the week as days below each other', async () => {
    const w = await mountCalendar({ calendarViewMode: 'week' })
    expect(title(w)).toMatch(/^Jul 13\s–\s19$/)
    expect(w.findAll('[data-testid="calendar-week-phone"] section')).toHaveLength(7)
    expect(w.findAll('[data-testid="calendar-task-t1"]')).toHaveLength(1)
  })

  it('leaves the years out of a week over New Year too', async () => {
    const w = await mountCalendar({ calendarViewMode: 'week', calendarDate: '2026-12-29' })
    expect(title(w)).toBe('Dec 28 – Jan 3')
  })
})

describe('ShiftCalendar on a wide screen', () => {
  beforeEach(() => phone(false))

  it('draws bars without asking for shifts', async () => {
    api.get.mockClear()
    const w = await mountCalendar({ calendarViewMode: 'month' })
    expect(w.text()).toContain('Grill')
    expect(api.get).not.toHaveBeenCalled()
  })

  it('opens the event only for those who have a page to open', async () => {
    const name = 'button[aria-label="Open event Festival"]'
    expect((await mountCalendar({ calendarViewMode: 'week' })).find(name).exists()).toBe(false)

    const w = await mountCalendar({ calendarViewMode: 'week', events: [event(true)] })
    await w.get(name).trigger('click')
    expect(w.emitted('navigateEvent')).toHaveLength(1)
  })

  it('names both years of a week over New Year', async () => {
    const w = await mountCalendar({ calendarViewMode: 'week', calendarDate: '2026-12-29' })
    expect(title(w)).toMatch(/^Dec 28, 2026\s–\sJan 3, 2027$/)
  })

  it('goes from the 31st to the last day of a shorter month', async () => {
    const w = await mountCalendar({ calendarViewMode: 'month', calendarDate: '2026-08-31' })
    await w.get('[data-testid="btn-calendar-next"]').trigger('click')
    expect(title(w)).toBe('September 2026')
    expect(w.emitted('update:calendarDate')!.at(-1)).toEqual(['2026-09-30'])
  })
})
