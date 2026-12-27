// @vitest-environment jsdom
import { flushPromises, shallowMount } from '@vue/test-utils'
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
 * not in the organisers' one, which people only in charge never see.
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

vi.mock('@/stores/notification', () => ({
  useNotificationStore: () => ({ unreadCount: 0, hasUnread: false }),
}))

vi.mock('@/composables/useChangelogStatus', () => ({
  useChangelogStatus: () => ({ hasNewVersions: ref(false) }),
}))

// The real one injects the provider's context, which a shallow mount has none of.
const phone = vi.hoisted(() => ({ is: false, setOpenMobile: vi.fn() }))
vi.mock('@/components/ui/sidebar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/sidebar')>()),
  useSidebar: () => ({
    isMobile: ref(phone.is),
    setOpenMobile: phone.setOpenMobile,
    state: ref('expanded'),
  }),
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
      { name: 'tasks', path: '/tasks', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  // The groups sit in the stubbed sidebar's slots, so those still render.
  const w = shallowMount(AppSidebar, {
    global: { plugins: [i18n, router], renderStubDefaultSlot: true },
  })
  return Object.assign(w, { router })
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
  phone.is = false
  phone.setOpenMobile.mockReset()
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
    const [platform, ...organise] = await groups()
    const entry = platform.find((item) => item.routeName === 'shared-lists')
    expect(entry).toMatchObject({ titleKey: 'navigation.sidebar.items.sharedLists.label' })
    const elsewhere = organise.flat().map((item) => item.routeName)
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

describe('AppSidebar: the event group', () => {
  it('is headed by the name of the selected event', async () => {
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
    return platform.filter((i) => i.defaultOpen).map((i) => i.routeName)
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

describe('AppSidebar: "Organise"', () => {
  async function organise(): Promise<NavItem[]> {
    const w = await mountSidebar()
    const group = w
      .findAllComponents(NavMain)
      .find((nav) => nav.props('groupLabelKey') === 'navigation.sidebar.items.management.label')
    return (group?.props('items') as NavItem[] | undefined) ?? []
  }
  const names = (items: NavItem[]) => items.map((item) => item.routeName)

  it('leads into the selected event’s area, with the requests waiting there', async () => {
    auth.selectedEvent = { ...PLAIN_MEMBER, can_manage: true, pending_request_count: 2 }
    auth.isManager = true
    auth.canManageEvent = () => true
    const items = await organise()
    expect(names(items)).toEqual(['manage-overview', 'my-events', 'reporting'])
    expect(items[0]).toMatchObject({
      to: { name: 'manage-overview', params: { eventId: 'e1' } },
      badge: 2,
      badgeLabel: '2 requests waiting',
    })
    // Flat: the pages behind them are in the area's own menu.
    expect(items.some((item) => item.items)).toBe(false)
  })

  it('leaves the event out when it is not one of theirs, or none is open', async () => {
    auth.isManager = true
    expect(names(await organise())).toEqual(['my-events', 'reporting'])
    auth.selectedEvent = null
    auth.canManageEvent = () => true
    expect(names(await organise())).toEqual(['my-events', 'reporting'])
  })

  it('has no way to the platform, not even for the superadmin', async () => {
    auth.isManager = true
    auth.isAdmin = true
    auth.canManageEvent = () => true
    const all = names((await groups()).flat())
    expect(all).toContain('manage-overview')
    expect(all.filter((name) => name?.startsWith('admin-'))).toEqual([])
  })

  it('is not there for a plain member', async () => {
    expect(await organise()).toEqual([])
  })
})

describe('AppSidebar: opened over the page', () => {
  it('closes with every page, and leaves nothing behind once it is gone', async () => {
    phone.is = true
    const w = await mountSidebar()
    phone.setOpenMobile.mockClear()
    await w.router.push('/tasks')
    await flushPromises()
    expect(phone.setOpenMobile).toHaveBeenCalledExactlyOnceWith(false)

    // The menu unmounts on every change of level: a hook left on the router
    // would pile up.
    w.unmount()
    await w.router.push('/')
    await flushPromises()
    expect(phone.setOpenMobile).toHaveBeenCalledTimes(1)
  })
})
