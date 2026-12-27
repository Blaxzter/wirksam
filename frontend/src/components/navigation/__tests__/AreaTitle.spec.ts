// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAreaStore } from '@/stores/area'

import PostAuthHeader from '@/components/layout/postauth/PostAuthHeader.vue'
import AreaTitle from '@/components/navigation/AreaTitle.vue'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

import { visit } from './area-routes'

/**
 * What tells the levels apart besides the colour: a picture, the name and a
 * word. A name that is not known yet is a placeholder, never another event's.
 */

const auth = reactive({
  profile: { id: 'u1' },
  isAdmin: false,
  managedEventIds: ['e1'],
  selectedEvent: null as EventRead | null,
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/stores/adminBadge', () => ({ useAdminBadgeStore: () => ({ pending: 0 }) }))

const breadcrumbs = [{ title: 'Tasks', to: '/app/tasks' }, { title: 'Bar' }]
vi.mock('@/stores/breadcrumb', () => ({ useBreadcrumbStore: () => ({ breadcrumbs }) }))

const event = (id: string, name: string) => ({ id, name }) as EventRead

async function mountAt(paths: string[], withBack = false) {
  const router = await visit(...paths)
  return mount(AreaTitle, { props: { withBack }, global: { plugins: [i18n, router] } })
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  sessionStorage.clear()
  setActivePinia(createPinia())
  auth.selectedEvent = event('e1', 'Harvest fair')
})

describe('AreaTitle', () => {
  it('shows the event’s tile, its name and the word for the level', async () => {
    const w = await mountAt(['/app/manage/e1'])
    expect(w.attributes('data-testid')).toBe('area-title')
    expect(w.get('[data-testid="event-logo-fallback"]').text()).toBe('H')
    expect(w.text()).toContain('Harvest fair')
    expect(w.text()).toContain('Management')
    expect(w.find('[data-slot="skeleton"]').exists()).toBe(false)
  })

  it('waits with a placeholder instead of naming the selected event', async () => {
    const w = await mountAt(['/app/manage/e2'])
    expect(w.text()).not.toContain('Harvest fair')
    expect(w.find('[data-testid="area-title-loading"]').exists()).toBe(true)
    expect(w.text()).toContain('Management')

    useAreaStore().publish({
      eventId: 'e2',
      event: event('e2', 'Lantern night'),
      waiting: 0,
      usesVouchers: false,
    })
    await w.vm.$nextTick()
    expect(w.text()).toContain('Lantern night')
    expect(w.find('[data-slot="skeleton"]').exists()).toBe(false)
  })

  it('stops waiting for an event that does not exist or did not load', async () => {
    const w = await mountAt(['/app/manage/e2'])
    useAreaStore().report('e2', 'missing')
    await w.vm.$nextTick()
    expect(w.find('[data-slot="skeleton"]').exists()).toBe(false)
    expect(w.find('[data-testid="area-title-unavailable"]').exists()).toBe(true)
    expect(w.text()).toContain('Event')
  })

  it('names the platform, with a shield in place of an event', async () => {
    const w = await mountAt(['/app/admin'])
    expect(w.text()).toContain('Platform')
    expect(w.find('svg').exists()).toBe(true)
    expect(w.find('[data-testid^="event-logo"]').exists()).toBe(false)
  })

  it('has the way out only where it is asked for', async () => {
    expect((await mountAt(['/app/admin'])).find('a').exists()).toBe(false)

    const w = await mountAt(['/app/tasks', '/app/admin'], true)
    const back = w.get('[data-testid="area-back-mobile"]')
    expect(back.attributes('href')).toBe('/app/tasks')
    expect(back.text()).toBe('App')
    expect(back.attributes('aria-label')).toBe('Back to the app')
    // At least 44 by 44 px, and never the part that gives way to a long name.
    expect(back.classes()).toEqual(expect.arrayContaining(['h-11', 'min-w-11', 'shrink-0']))
  })
})

describe('the top bar', () => {
  async function barAt(path: string) {
    const router = await visit(path)
    const stubs = { NotificationBell: true, MobileUserMenu: true, SidebarTrigger: true }
    return mount(PostAuthHeader, { global: { plugins: [i18n, router], stubs } })
  }

  it.each([
    ['/app/manage/e1', ['frame-event']],
    ['/app/admin', ['frame-platform', 'dark']],
  ])('wears the frame on %s, with the title in place of the breadcrumbs', async (path, frame) => {
    const w = await barAt(path)
    expect(w.get('header').classes()).toEqual(expect.arrayContaining(frame))
    // Once, so that a screen reader does not hear it twice.
    expect(w.findAll('[data-testid="area-title"]')).toHaveLength(1)
    expect(w.find('[data-testid="area-back-mobile"]').exists()).toBe(true)
    expect(w.text()).not.toContain('Tasks')
    expect(w.find('#page-header-slot').exists()).toBe(true)
  })

  it('is as before in the app', async () => {
    const w = await barAt('/app/tasks/t1')
    expect(w.get('header').classes().join(' ')).not.toMatch(/frame-|border-b/)
    expect(w.find('[data-testid="area-title"]').exists()).toBe(false)
    expect(w.text()).toContain('Tasks')
  })
})
