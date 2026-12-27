// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import AreaBottomNav from '@/components/navigation/AreaBottomNav.vue'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

import { visit } from './area-routes'

const auth = reactive({
  profile: { id: 'u1' },
  isAdmin: false,
  managedEventIds: ['e1'],
  selectedEvent: null as EventRead | null,
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
const badge = reactive({ pending: 0 })
vi.mock('@/stores/adminBadge', () => ({ useAdminBadgeStore: () => badge }))

const passthrough = { template: '<div><slot /></div>' }
const stubs = {
  Drawer: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
  DrawerContent: passthrough,
  DrawerHeader: passthrough,
  DrawerTitle: passthrough,
  DrawerDescription: passthrough,
}

async function mountAt(path: string) {
  const router = await visit(path)
  const w = mount(AreaBottomNav, { global: { plugins: [i18n, router], stubs } })
  const bar = w.get('[data-testid="area-bottom-nav"]')
  const tabs = () =>
    bar.findAll('a, button').map((tab) => tab.attributes('data-testid')!.replace('area-nav-', ''))
  const rows = () =>
    w
      .findAll('[data-testid^="mobile-more-manage-"]')
      .map((row) => row.attributes('data-testid')!.replace('mobile-more-', ''))
  return { w, router, bar, tabs, rows }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  sessionStorage.clear()
  setActivePinia(createPinia())
  auth.selectedEvent = { id: 'e1', name: 'Harvest fair', pending_request_count: 2 } as EventRead
  badge.pending = 0
})

describe('AreaBottomNav: an event', () => {
  it('has four pages and "More", with the requests on People', async () => {
    const { bar, tabs } = await mountAt('/app/manage/e1')
    expect(bar.attributes('aria-label')).toBe('Event management menu')
    expect(bar.classes()).not.toContain('frame-platform')
    expect(tabs()).toEqual([
      'manage-overview',
      'manage-people',
      'manage-details',
      'manage-hours',
      'more',
    ])
    const people = bar.get('[data-testid="area-nav-manage-people"]')
    expect(people.attributes('href')).toBe('/app/manage/e1/people')
    expect(people.get('.sr-only').text()).toBe('2 requests waiting')
    expect(bar.get('[aria-current="page"]').attributes('data-testid')).toBe(
      'area-nav-manage-overview',
    )
  })

  it('keeps the other pages in the sheet, vouchers only when used', async () => {
    const { w, rows } = await mountAt('/app/manage/e1')
    const more = w.get('[data-testid="area-nav-more"]')
    await more.trigger('click')
    expect(more.attributes('aria-expanded')).toBe('true')
    expect(rows()).toEqual(['manage-locations', 'manage-map'])
    auth.selectedEvent = { ...auth.selectedEvent!, voucher_task_count: 1 }
    await flushPromises()
    expect(rows()).toEqual(['manage-vouchers', 'manage-locations', 'manage-map'])
  })

  it('closes the sheet on a tap, and lights "More" on the page behind it', async () => {
    const { w, rows } = await mountAt('/app/manage/e1')
    const more = w.get('[data-testid="area-nav-more"]')
    expect(more.classes()).not.toContain('text-primary')
    await more.trigger('click')
    await w.get('[data-testid="mobile-more-manage-map"]').trigger('click')
    await flushPromises()
    expect(rows()).toEqual([])
    expect(more.classes()).toContain('text-primary')
    expect(more.attributes('aria-current')).toBeUndefined()
  })
})

describe('AreaBottomNav: the platform', () => {
  it('has its four pages under short names, and no sheet', async () => {
    badge.pending = 120
    const { w, bar, tabs } = await mountAt('/app/admin/events')
    expect(bar.attributes('aria-label')).toBe('Platform menu')
    expect(bar.classes()).toEqual(expect.arrayContaining(['frame-platform', 'dark']))
    expect(tabs()).toEqual(['admin-overview', 'admin-events', 'admin-users', 'admin-activity'])
    expect(bar.get('[data-testid="area-nav-admin-activity"]').text()).toBe('Log')
    const users = bar.get('[data-testid="area-nav-admin-users"]')
    expect(users.text()).toContain('99+')
    expect(users.get('.sr-only').text()).toBe('120 registrations waiting')
    expect(w.find('[data-testid="area-nav-more"]').exists()).toBe(false)
  })
})
