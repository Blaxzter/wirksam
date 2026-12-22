// @vitest-environment jsdom
import { RouterLinkStub, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AdminOverview } from '@/client/types.gen'
import i18n from '@/locales/i18n'
import PlatformOverviewView from '@/views/admin/PlatformOverviewView.vue'

/**
 * The platform overview asks for the period in the URL (7 days unless it says
 * otherwise), asks again when the period is switched, shows only the blocks
 * the API says need attention, and falls back to the frontend's own version
 * when the API has none.
 */

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

// Reactive, so that a change of route reaches the view's watcher.
const route = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return reactive({ name: 'admin-overview', query: {} as Record<string, string> })
})
const router = vi.hoisted(() => ({ replace: vi.fn() }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => route,
  useRouter: () => router,
}))

function overview(days = 7): AdminOverview {
  return {
    days,
    generated_at: '2026-12-21T14:00:00',
    kpis: {
      accounts_total: 1284,
      accounts_new: { current: 31, previous: 20 },
      active_accounts: { current: 412, previous: 389 },
      events_running: 9,
      events_upcoming: 23,
      bookings: { current: 88, previous: 100 },
      list_signups: { current: 12, previous: 0 },
      sandboxes_active: 21,
      sandboxes_max: 25,
      sandbox_enabled: true,
    },
    attention: {
      open_items: 2,
      pending_registrations: {
        count: 4,
        oldest_at: '2026-12-18T09:00:00',
        registration_mode: 'approval',
        needs_attention: true,
      },
      events_without_owner: {
        count: 4,
        sample: [
          { id: 'e1', name: 'Sommerfest Nordstadt' },
          { id: 'e2', name: 'Tafel Ausgabe Mi' },
        ],
        needs_attention: true,
      },
      guest_mail_limit: [],
      storage_deletions: {
        count: 3,
        oldest_at: null,
        backend: 's3',
        needs_attention: false,
      },
      sandbox: { active: 21, max: 25, needs_attention: false },
    },
    weekly_signups: Array.from({ length: 12 }, (_, i) => ({
      week_start: `2026-10-${String(i + 1).padStart(2, '0')}`,
      iso_year: 2026,
      iso_week: 39 + i,
      count: i === 10 ? 41 : 9 + i,
    })),
    recent_activity: [
      {
        ts: '2026-12-21T13:32:00',
        day: '2026-12-21',
        kind: 'event.created',
        event_name: 'Weihnachtsmarkt Altstadt',
        actor_label: 'M. Weber',
      },
      {
        ts: '2026-12-21T12:00:00',
        day: '2026-12-21',
        kind: 'accounts.registered',
        count: 3,
        pending_count: 2,
      },
    ],
    system: {
      sentry_enabled: false,
      app_version: null,
      migrations_current: true,
      db_revision: 'abc',
      code_heads: ['abc'],
      registration_mode: 'approval',
      turnstile_enabled: true,
      emails_configured: false,
      sandbox_enabled: true,
      sandbox_ttl_minutes: 60,
      sandbox_max_active: 25,
      shared_lists_enabled: true,
      storage_backend: 's3',
    },
  }
}

function mountView() {
  return mount(PlatformOverviewView, {
    global: { plugins: [i18n, createPinia()], stubs: { RouterLink: RouterLinkStub } },
  })
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
  route.name = 'admin-overview'
  route.query = {}
  api.get.mockImplementation(({ query }: { query: { days: number } }) =>
    Promise.resolve({ data: overview(query.days) }),
  )
})

describe('PlatformOverviewView', () => {
  it('asks for the last 7 days by default, and for 30 after switching', async () => {
    const w = mountView()
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith({ url: '/admin/overview', query: { days: 7 } })
    expect(w.get('[data-testid="overview-period-7"]').attributes('aria-pressed')).toBe('true')

    await w.get('[data-testid="overview-period-30"]').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith({ url: '/admin/overview', query: { days: 30 } })
    expect(router.replace).toHaveBeenCalledWith({ query: { days: '30' } })
    expect(w.get('[data-testid="overview-period-30"]').attributes('aria-pressed')).toBe('true')
    expect(w.get('[data-testid="overview-kpi-accounts"]').text()).toContain('new in 30 days')
  })

  it('opens on the period the URL names', async () => {
    route.query = { days: '90' }
    mountView()
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith({ url: '/admin/overview', query: { days: 90 } })
  })

  it('follows back and forward, but not the next page’s query on the way out', async () => {
    route.query = { days: '30' }
    mountView()
    await flushPromises()
    route.query = { days: '90' }
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith({ url: '/admin/overview', query: { days: 90 } })
    const calls = api.get.mock.calls.length

    route.name = 'admin-events'
    route.query = {}
    await flushPromises()
    expect(api.get).toHaveBeenCalledTimes(calls)
  })

  it('shows the key figures with their trend, and none where there was nothing before', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid="overview-kpi-accounts"]').text()).toContain('1,284')
    expect(w.get('[data-testid="overview-kpi-active"]').text()).toContain('+6%')
    expect(w.get('[data-testid="overview-kpi-bookings"]').text()).toContain('\u221212%')
    expect(w.get('[data-testid="overview-kpi-bookings"]').text()).toContain('on the week before')
    const lists = w.get('[data-testid="overview-kpi-list-signups"]')
    expect(lists.find('[data-testid="overview-kpi-lead"]').exists()).toBe(false)
    expect(lists.text()).toContain('nothing to compare with')
    expect(w.get('[data-testid="overview-kpi-sandboxes"]').text()).toContain('of 25')
  })

  it('lists only the blocks that need attention', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid="overview-attention-pending"]').exists()).toBe(true)
    expect(w.find('[data-testid="overview-attention-no-owner"]').exists()).toBe(true)
    expect(w.find('[data-testid="overview-attention-storage"]').exists()).toBe(false)
    expect(w.find('[data-testid="overview-attention-sandbox"]').exists()).toBe(false)
    expect(w.find('[data-testid="overview-attention-mail-limit"]').exists()).toBe(false)
    expect(w.get('[data-testid="overview-attention-count"]').text()).toBe('2 open items')

    const owner = w.get('[data-testid="overview-attention-no-owner"]').text()
    expect(owner).toContain('4 events without an active owner')
    expect(owner).toContain('“Sommerfest Nordstadt”, “Tafel Ausgabe Mi”, and 2 more')
    const review = w.get('[data-testid="overview-attention-pending"]').findComponent(RouterLinkStub)
    expect(review.props('to')).toEqual({ name: 'admin-users', query: { status: 'pending' } })
    const view = w.get('[data-testid="overview-attention-no-owner"]').findComponent(RouterLinkStub)
    expect(view.props('to')).toEqual({ name: 'admin-events', query: { filter: 'no_owner' } })
    expect(w.get('[data-testid="overview-attention-pending"]').text()).toContain(
      'Sign-up with approval',
    )
  })

  it('says so when nothing is open', async () => {
    const quiet = overview()
    quiet.attention.pending_registrations.needs_attention = false
    quiet.attention.events_without_owner.needs_attention = false
    quiet.attention.open_items = 0
    api.get.mockResolvedValue({ data: quiet })
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid="overview-attention-empty"]').text()).toBe(
      'Nothing is open right now.',
    )
    expect(w.find('[data-testid="overview-attention-count"]').exists()).toBe(false)
  })

  it('shows the mail limit per event, and the storage queue and demo load when flagged', async () => {
    const busy = overview()
    busy.attention.guest_mail_limit = [
      { event_id: 'e3', event_name: 'Stadtlauf 2027', mails_24h: 200, limit: 200 },
    ]
    busy.attention.storage_deletions.needs_attention = true
    busy.attention.sandbox.needs_attention = true
    api.get.mockResolvedValue({ data: busy })
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid="overview-attention-mail-limit"]').text()).toContain(
      '“Stadtlauf 2027” · 200 of 200 mails in the last 24 hours',
    )
    expect(w.get('[data-testid="overview-attention-storage"]').text()).toContain(
      'Storage: S3 storage',
    )
    expect(w.get('[data-testid="overview-attention-sandbox"]').text()).toContain(
      'Demo events: 21 of 25 running',
    )
  })

  it('falls back to the frontend’s version and says how the deployment is set up', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid="overview-system-version"]').text()).toBe(__APP_VERSION__)
    expect(w.get('[data-testid="overview-system-database"]').text()).toBe('✓ up to date')
    expect(w.get('[data-testid="overview-system-registration"]').text()).toBe('with approval')
    expect(w.get('[data-testid="overview-system-emails"]').text()).toBe('not set up')
    expect(w.get('[data-testid="overview-system-sandbox"]').text()).toBe('on · 60 min')
    expect(w.get('[data-testid="overview-system-storage"]').text()).toBe('S3 storage')
    expect(w.get('[data-testid="overview-system-error-reports"]').text()).toBe('off')
  })

  it('shows the version the API reports when there is one', async () => {
    const released = overview()
    released.system.app_version = 'v0.33.0'
    released.system.migrations_current = false
    api.get.mockResolvedValue({ data: released })
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid="overview-system-version"]').text()).toBe('v0.33.0')
    expect(w.get('[data-testid="overview-system-database"]').text()).toBe('not up to date')
  })

  it('shows the newest feed items, linking to all activity', async () => {
    const w = mountView()
    await flushPromises()
    const items = w.findAll('[data-testid="overview-recent-item"]')
    expect(items).toHaveLength(2)
    expect(items[0]!.text()).toContain('Event “Weihnachtsmarkt Altstadt” created · owner M. Weber')
    expect(items[1]!.text()).toContain('3 new accounts registered, 2 waiting for approval')
  })

  it('offers to try again when the overview does not load', async () => {
    api.get.mockRejectedValueOnce(new Error('down'))
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid="overview-error"]').exists()).toBe(true)
    api.get.mockResolvedValue({ data: overview() })
    await w.get('[data-testid="overview-error"] button').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="overview-error"]').exists()).toBe(false)
    expect(w.find('[data-testid="overview-content"]').exists()).toBe(true)
  })

  it('keeps the old numbers on screen, marked busy, while a new period loads', async () => {
    const w = mountView()
    await flushPromises()
    let resolve: (v: unknown) => void = () => {}
    api.get.mockReturnValue(new Promise((r) => (resolve = r)))
    await w.get('[data-testid="overview-period-90"]').trigger('click')
    expect(w.get('[data-testid="overview-content"]').attributes('aria-busy')).toBe('true')
    expect(w.get('[data-testid="overview-kpi-accounts"]').text()).toContain('1,284')
    resolve({ data: overview(90) })
    await flushPromises()
    expect(w.get('[data-testid="overview-content"]').attributes('aria-busy')).toBe('false')
  })

  it('keeps the figures dimmed when the new period fails to load', async () => {
    const w = mountView()
    await flushPromises()
    api.get.mockRejectedValueOnce(new Error('down'))
    await w.get('[data-testid="overview-period-30"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="overview-error"]').exists()).toBe(true)
    expect(w.get('[data-testid="overview-content"]').classes()).toContain('opacity-60')

    await w.get('[data-testid="overview-error"] button').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="overview-content"]').classes()).not.toContain('opacity-60')
  })

  it('says how many events are still to come, one or more', async () => {
    const one = overview()
    one.kpis.events_upcoming = 1
    api.get.mockResolvedValue({ data: one })
    i18n.global.locale.value = 'de'
    const w = mountView()
    await flushPromises()
    expect(w.get('[data-testid="overview-kpi-events"]').text()).toContain('1 kommt noch')
  })
})
