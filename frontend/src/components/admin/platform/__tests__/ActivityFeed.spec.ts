// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ActivityFeed from '@/components/admin/platform/ActivityFeed.vue'

import type { ActivityItem, ActivityPage } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * The platform feed: items under one heading per day, "Load older" asks for
 * the page before `next_before` and disappears on the last page, and a page
 * whose last day was cut short says so under that day.
 */

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

const toastApiError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-errors', () => ({ toastApiError }))

function item(over: Partial<ActivityItem>): ActivityItem {
  return { ts: '2026-12-21T13:32:00', day: '2026-12-21', kind: 'event.created', ...over }
}

const FIRST: ActivityPage = {
  items: [
    item({ event_name: 'Weihnachtsmarkt Altstadt', actor_label: 'M. Weber' }),
    item({
      ts: '2026-12-21T12:00:00',
      kind: 'shared_list.signups',
      list_title: 'Kuchenbuffet',
      count: 12,
      guest_count: 5,
    }),
    item({
      ts: '2026-12-20T17:00:00',
      day: '2026-12-20',
      kind: 'help_request.created',
      event_name: 'Stadtlauf 2027',
      task_name: 'Wasserausgabe',
      count: 4,
    }),
  ],
  next_before: '2026-12-19T23:00:00',
  truncated: true,
}

const SECOND: ActivityPage = {
  items: [
    item({
      ts: '2026-12-14T10:00:00',
      day: '2026-12-14',
      kind: 'event.members_joined',
      event_name: 'Gemeindefest',
      count: 3,
    }),
    item({ ts: '2026-12-14T09:00:00', day: '2026-12-14', kind: 'accounts.registered', count: 1 }),
  ],
  next_before: null,
  truncated: false,
}

function mountFeed() {
  return mount(ActivityFeed, { global: { plugins: [i18n, createPinia()] } })
}

const systemTimeZone = process.env.TZ

beforeEach(() => {
  vi.resetAllMocks()
  process.env.TZ = 'UTC'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 21, 15))
  i18n.global.locale.value = 'en'
  api.get.mockImplementation(({ query }: { query: { before?: string } }) =>
    Promise.resolve({ data: query.before ? SECOND : FIRST }),
  )
})

afterEach(() => {
  vi.useRealTimers()
  // Assigning undefined would store the string "undefined", a zone of its own.
  if (systemTimeZone === undefined) delete process.env.TZ
  else process.env.TZ = systemTimeZone
})

describe('ActivityFeed', () => {
  it('groups the items by day, under today, yesterday and a date', async () => {
    const w = mountFeed()
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith({ url: '/admin/activity', query: { limit: 30 } })
    const headings = w.findAll('[data-testid="activity-day-heading"]').map((h) => h.text())
    expect(headings).toEqual(['Today', 'Yesterday'])
    const today = w.get('[data-testid="activity-day-2026-12-21"]')
    expect(today.findAll('[data-testid="activity-item"]')).toHaveLength(2)
    expect(today.text()).toContain('Event “Weihnachtsmarkt Altstadt” created · owner M. Weber')
    expect(today.text()).toContain(
      '12 sign-ups through the list “Kuchenbuffet” (5 of them by guests)',
    )
    expect(today.text()).toContain('Shared list')
    expect(w.get('[data-testid="activity-day-2026-12-20"]').text()).toContain(
      'Help call from “Stadtlauf 2027” · Wasserausgabe · 4 people reached',
    )
  })

  it('notes a day that was cut short, under that day only', async () => {
    const w = mountFeed()
    await flushPromises()
    expect(
      w
        .get('[data-testid="activity-day-2026-12-20"]')
        .find('[data-testid="activity-day-truncated"]')
        .exists(),
    ).toBe(true)
    expect(w.findAll('[data-testid="activity-day-truncated"]')).toHaveLength(1)
  })

  it('loads older days with `before`, and stops offering more on the last page', async () => {
    const w = mountFeed()
    await flushPromises()
    await w.get('[data-testid="activity-load-more"]').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith({
      url: '/admin/activity',
      query: { limit: 30, before: '2026-12-19T23:00:00' },
    })
    const older = w.get('[data-testid="activity-day-2026-12-14"]')
    expect(older.text()).toContain('Monday, December 14')
    expect(older.text()).toContain('3 people joined “Gemeindefest”')
    expect(older.text()).toContain('1 new account registered')
    expect(w.find('[data-testid="activity-load-more"]').exists()).toBe(false)
  })

  it('keeps what it shows when older days fail to load', async () => {
    const w = mountFeed()
    await flushPromises()
    api.get.mockRejectedValueOnce(new Error('down'))
    await w.get('[data-testid="activity-load-more"]').trigger('click')
    await flushPromises()
    expect(toastApiError).toHaveBeenCalled()
    expect(w.findAll('[data-testid="activity-item"]')).toHaveLength(3)
    expect(w.find('[data-testid="activity-load-more"]').exists()).toBe(true)
  })

  it('says when nothing has happened, and offers a retry when the feed does not load', async () => {
    api.get.mockResolvedValueOnce({ data: { items: [], next_before: null, truncated: false } })
    const empty = mountFeed()
    await flushPromises()
    expect(empty.get('[data-testid="activity-feed-empty"]').text()).toBe(
      'Nothing has happened yet.',
    )

    api.get.mockRejectedValueOnce(new Error('down'))
    const broken = mountFeed()
    await flushPromises()
    expect(broken.find('[data-testid="activity-feed-error"]').exists()).toBe(true)
    await broken.get('[data-testid="activity-feed-error"] button').trigger('click')
    await flushPromises()
    expect(broken.findAll('[data-testid="activity-item"]')).toHaveLength(3)
  })
})
