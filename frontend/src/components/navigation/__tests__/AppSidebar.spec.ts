// @vitest-environment jsdom
import { shallowMount } from '@vue/test-utils'
import { ref } from 'vue'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import AppSidebar from '@/components/navigation/AppSidebar.vue'
import NavMain, { type NavItem } from '@/components/navigation/NavMain.vue'

import i18n from '@/locales/i18n'

/**
 * The shared-lists entry: for whoever runs the selected event or is in charge
 * of one of its tasks, never for a plain member, in a demo event or on a
 * deployment that switched the feature off. It sits in the event's own group,
 * not in the management one, which people only in charge never see.
 */

const auth = vi.hoisted(() => ({
  selectedEvent: null as Record<string, unknown> | null,
  profile: null,
  isManager: false,
  isAdmin: false,
  canManageEvent: (): boolean => false,
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

const sidebar = vi.hoisted(() => ({
  tasks: [] as unknown[],
  bookings: [] as unknown[],
  fetch: () => {},
}))
vi.mock('@/stores/sidebar', () => ({ useSidebarStore: () => sidebar }))

const badge = vi.hoisted(() => ({ pending: 0, loaded: false, refresh: vi.fn() }))
vi.mock('@/stores/adminBadge', () => ({ useAdminBadgeStore: () => badge }))

vi.mock('@/stores/notification', () => ({
  useNotificationStore: () => ({ unreadCount: 0, hasUnread: false }),
}))

vi.mock('@/composables/useChangelogStatus', () => ({
  useChangelogStatus: () => ({ hasNewVersions: ref(false) }),
}))

// The real one injects the provider's context, which a shallow mount has none of.
vi.mock('@/components/ui/sidebar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/sidebar')>()),
  useSidebar: () => ({ isMobile: ref(false), setOpenMobile: () => {}, state: ref('expanded') }),
}))

const PLAIN_MEMBER = {
  id: 'e1',
  is_sandbox: false,
  can_manage: false,
  managed_task_count: 0,
}

async function mountSidebar(path = '/') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'home', path: '/', component: { template: '<div />' } },
      {
        name: 'event-settings',
        path: '/event-settings/:eventId?',
        component: { template: '<div />' },
      },
    ],
  })
  await router.push(path)
  await router.isReady()
  // The groups sit in the stubbed sidebar's slots, so those still render.
  return shallowMount(AppSidebar, {
    global: { plugins: [i18n, router], renderStubDefaultSlot: true },
  })
}

async function groups() {
  const w = await mountSidebar()
  return w.findAllComponents(NavMain).map((nav) => nav.props('items') as NavItem[])
}

async function eventItems(): Promise<string[]> {
  const [platform] = await groups()
  return platform.map((item) => item.routeName ?? '')
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  auth.selectedEvent = { ...PLAIN_MEMBER }
  auth.isManager = false
  auth.canManageEvent = () => false
  auth.isAdmin = false
  badge.pending = 0
  badge.loaded = false
  badge.refresh.mockReset()
})

afterEach(() => {
  sidebar.bookings = []
  vi.unstubAllGlobals()
  delete globalThis.__APP_CONFIG__
})

describe('AppSidebar: shared lists', () => {
  it('is offered to whoever runs the event', async () => {
    auth.selectedEvent = { ...PLAIN_MEMBER, can_manage: true }
    auth.isManager = true
    const [platform, ...management] = await groups()
    const entry = platform.find((item) => item.routeName === 'shared-lists')
    expect(entry).toMatchObject({ titleKey: 'navigation.sidebar.items.sharedLists.label' })
    const elsewhere = management.flat().map((item) => item.routeName)
    expect(elsewhere).not.toContain('shared-lists')
  })

  it('is offered to someone only in charge of one of its tasks', async () => {
    auth.selectedEvent = { ...PLAIN_MEMBER, managed_task_count: 1 }
    expect(await eventItems()).toContain('shared-lists')
  })

  it('sits right after the teams', async () => {
    auth.selectedEvent = { ...PLAIN_MEMBER, can_manage: true, team_count: 1 }
    const items = await eventItems()
    expect(items.indexOf('shared-lists')).toBe(items.indexOf('teams') + 1)
  })

  it('is not offered to a plain member, or without an event', async () => {
    expect(await eventItems()).not.toContain('shared-lists')
    auth.selectedEvent = null
    expect(await eventItems()).not.toContain('shared-lists')
  })

  it('is offered in a demo event too, whose lists mail nobody', async () => {
    auth.selectedEvent = { ...PLAIN_MEMBER, can_manage: true, is_sandbox: true }
    expect(await eventItems()).toContain('shared-lists')
  })

  it('is not offered while the deployment has switched it off', async () => {
    globalThis.__APP_CONFIG__ = { SHARED_LISTS_ENABLED: 'false' }
    auth.selectedEvent = { ...PLAIN_MEMBER, can_manage: true }
    expect(await eventItems()).not.toContain('shared-lists')
  })
})

describe('AppSidebar: the event entry', () => {
  async function eventEntry(path: string): Promise<NavItem> {
    auth.selectedEvent = { ...PLAIN_MEMBER, can_manage: true, pending_request_count: 2 }
    auth.isManager = true
    auth.canManageEvent = () => true
    const w = await mountSidebar(path)
    return w
      .findAllComponents(NavMain)
      .flatMap((nav) => nav.props('items') as NavItem[])
      .find((item) => item.routeName === 'event-settings')!
  }

  it('follows the selected event, with what waits there', async () => {
    const entry = await eventEntry('/')
    expect(entry.routeParams).toBeUndefined()
    expect(entry.badge).toBe(2)
  })

  it('stays with another event while its settings are open', async () => {
    const entry = await eventEntry('/event-settings/e2')
    expect(entry.routeParams).toEqual({ eventId: 'e2' })
    expect(entry.items?.every((tab) => tab.routeParams?.eventId === 'e2')).toBe(true)
    expect(entry.badge).toBe(0)
  })

  it('keeps the address of the selected event too, with what waits there', async () => {
    // Another path for the same event reads as leaving the page, and a form
    // with unsaved changes would ask about it.
    const entry = await eventEntry('/event-settings/e1')
    expect(entry.routeParams).toEqual({ eventId: 'e1' })
    expect(entry.items?.every((tab) => tab.routeParams?.eventId === 'e1')).toBe(true)
    expect(entry.badge).toBe(2)
  })

  it('heads the event group with the name of the selected event', async () => {
    auth.selectedEvent = { ...PLAIN_MEMBER, name: 'Sommerfest' }
    const w = await mountSidebar()
    expect(w.findComponent(NavMain).props('groupLabel')).toBe('Sommerfest')
  })
})

describe('AppSidebar: the task and booking lists', () => {
  function screenIsTall(matches: boolean) {
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  }
  const open = async () => {
    const [platform] = await groups()
    return platform.filter((i) => i.isActive).map((i) => i.routeName)
  }

  it('start open, but folded for an organiser on a short screen', async () => {
    screenIsTall(false)
    expect(await open()).toEqual(['tasks', 'my-bookings'])
    auth.isManager = true
    expect(await open()).toEqual([])
    screenIsTall(true)
    expect(await open()).toEqual(['tasks', 'my-bookings'])
  })

  it('names a booking without its times', async () => {
    sidebar.bookings = [
      { id: 'b1', slot_title: 'Bar 14:00-17:00', date: '2026-07-18', status: 'confirmed' },
    ]
    const [platform] = await groups()
    const bookings = platform.find((i) => i.routeName === 'my-bookings')
    expect(bookings?.items?.[0].title).toBe('Bar')
  })
})

describe('AppSidebar: platform administration', () => {
  /** The group under "Administration", by route name. */
  async function adminGroup(): Promise<NavItem[]> {
    const w = await mountSidebar()
    const navs = w.findAllComponents(NavMain)
    const group = navs.find((nav) => nav.props('groupLabelKey') === 'admin.sidebar.section')
    return (group?.props('items') as NavItem[] | undefined) ?? []
  }

  it('gives the superadmin the platform pages after "Manage events"', async () => {
    auth.isManager = true
    auth.isAdmin = true
    const items = await adminGroup()
    expect(items.map((item) => item.routeName)).toEqual([
      'my-events',
      'admin-overview',
      'admin-events',
      'admin-users',
      'admin-activity',
    ])
    expect(badge.refresh).toHaveBeenCalled()
  })

  it('puts the waiting registrations on user management, with words for a screen reader', async () => {
    auth.isAdmin = true
    badge.pending = 3
    badge.loaded = true
    const users = (await adminGroup()).find((item) => item.routeName === 'admin-users')
    expect(users).toMatchObject({ badge: 3, badgeLabel: '3 registrations waiting' })
  })

  it('shows a manager only "Manage events", and asks for no badge', async () => {
    auth.isManager = true
    const items = await adminGroup()
    expect(items.map((item) => item.routeName)).toEqual(['my-events'])
    expect(badge.refresh).not.toHaveBeenCalled()
  })

  it('shows a plain member no administration at all', async () => {
    expect(await adminGroup()).toEqual([])
    expect(badge.refresh).not.toHaveBeenCalled()
  })
})
