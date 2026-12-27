// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { h, reactive } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAreaStore } from '@/stores/area'

import { SidebarProvider } from '@/components/ui/sidebar'

import AreaSidebar from '@/components/navigation/AreaSidebar.vue'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

import { visit } from './area-routes'

// An open tooltip measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const auth = reactive({
  profile: { id: 'u1' },
  isAdmin: false,
  managedEventIds: ['e1', 'e2'],
  selectedEvent: null as EventRead | null,
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
const badge = reactive({ pending: 0 })
vi.mock('@/stores/adminBadge', () => ({ useAdminBadgeStore: () => badge }))

const event = (id: string, name: string, more: Partial<EventRead> = {}) =>
  ({ id, name, ...more }) as EventRead

async function mountAt(paths: string[], { collapsed = false } = {}) {
  const router = await visit(...paths)
  const w = mount(
    {
      render: () =>
        h(SidebarProvider, { defaultOpen: !collapsed }, () => h(AreaSidebar, { open: !collapsed })),
    },
    { attachTo: document.body, global: { plugins: [i18n, router], stubs: { NavUser: true } } },
  )
  const links = () =>
    w
      .findAll('[data-testid^="sidebar-link-"]')
      .map((link) => link.attributes('data-testid')!.replace('sidebar-link-', ''))
  return { w, router, links }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  document.body.innerHTML = ''
  sessionStorage.clear()
  setActivePinia(createPinia())
  auth.selectedEvent = event('e1', 'Harvest fair')
  badge.pending = 0
})

describe('AreaSidebar', () => {
  it('is the menu of the event, by name', async () => {
    const { w, links } = await mountAt(['/app/manage/e1/people'])
    expect(w.get('nav').attributes('aria-label')).toBe('Event management menu')
    expect(w.get('[data-testid="area-sidebar-title"]').text()).toContain('Harvest fair')
    expect(links()).toEqual([
      'manage-overview',
      'manage-people',
      'manage-details',
      'manage-hours',
      'manage-locations',
      'manage-map',
    ])
    expect(w.get('[data-sidebar="header"]').classes()).toContain('frame-event')
    expect(w.get('[data-testid="area-sidebar"]').classes()).not.toContain('frame-platform')
    // One group under a named menu: no heading of its own.
    expect(w.find('[data-sidebar="group-label"]').exists()).toBe(false)
    expect(w.findComponent({ name: 'NavUser' }).exists()).toBe(true)
  })

  it('marks the open page, for a screen reader too, and only that one', async () => {
    const { w, router } = await mountAt(['/app/manage/e1/people'])
    const current = () =>
      w.findAll('[aria-current="page"]').map((link) => link.attributes('data-testid'))
    expect(current()).toEqual(['sidebar-link-manage-people'])
    await router.push('/app/manage/e1')
    await flushPromises()
    expect(current()).toEqual(['sidebar-link-manage-overview'])
    expect(w.findAll('[data-active="true"]')).toHaveLength(1)
  })

  it('counts the requests on People, and drops the count with the last one', async () => {
    const { w } = await mountAt(['/app/manage/e1'])
    const publish = (waiting: number) =>
      useAreaStore().publish({
        eventId: 'e1',
        event: event('e1', 'Harvest fair'),
        waiting,
        usesVouchers: true,
      })
    publish(120)
    await flushPromises()
    const count = w.get('[data-testid="sidebar-badge-manage-people"]')
    expect(count.text()).toContain('99+')
    expect(count.get('.sr-only').text()).toBe('120 requests waiting')
    expect(w.find('[data-testid="sidebar-link-manage-vouchers"]').exists()).toBe(true)
    publish(0)
    await flushPromises()
    expect(w.find('[data-testid="sidebar-badge-manage-people"]').exists()).toBe(false)
  })

  it('starts with the way out, and says when the app has another event open', async () => {
    const { w } = await mountAt(['/app/tasks', '/app/manage/e2'])
    const back = w.get('[data-testid="area-back"]')
    expect(back.attributes('href')).toBe('/app/tasks')
    expect(back.text()).toContain('Back to the app')
    expect(w.get('[data-testid="area-back-hint"]').text()).toBe('Open there: Harvest fair')
    expect(w.findAll('a')[0].element).toBe(back.element)
  })

  it('is dark all over on the platform, with its own pages', async () => {
    badge.pending = 3
    const { w, links } = await mountAt(['/app/admin/users'])
    expect(w.get('nav').attributes('aria-label')).toBe('Platform menu')
    expect(w.get('[data-testid="area-sidebar"]').classes()).toEqual(
      expect.arrayContaining(['frame-platform', 'dark']),
    )
    expect(w.get('[data-sidebar="header"]').classes()).not.toContain('frame-event')
    expect(links()).toEqual(['admin-overview', 'admin-events', 'admin-users', 'admin-activity'])
    expect(w.get('[data-testid="sidebar-badge-admin-users"] .sr-only').text()).toBe(
      '3 registrations waiting',
    )
    expect(w.find('[data-testid="area-back-hint"]').exists()).toBe(false)
  })

  it('names its icons in tooltips while folded away', async () => {
    const { w } = await mountAt(['/app/tasks', '/app/manage/e2'], { collapsed: true })
    await w.get('[data-testid="area-back"]').trigger('focus')
    await flushPromises()
    const tip = document.body.querySelector('[data-slot="tooltip-content"]')
    expect(tip?.textContent).toContain('Back to the app · Open there: Harvest fair')
    expect(tip?.hasAttribute('hidden')).toBe(false)
  })
})
