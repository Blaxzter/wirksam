// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAreaStore } from '@/stores/area'

import { useAreaNav } from '@/composables/useAreaNav'

import { visit } from '@/components/navigation/__tests__/area-routes'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

const auth = reactive({
  profile: { id: 'u1' },
  isAdmin: false,
  managedEventIds: ['e1', 'e2'],
  selectedEvent: null as EventRead | null,
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
const badge = reactive({ pending: 0 })
vi.mock('@/stores/adminBadge', () => ({ useAdminBadgeStore: () => badge }))

const event = (id: string, more: Partial<EventRead> = {}) =>
  ({ id, name: `Event ${id}`, ...more }) as EventRead

async function navAt(...paths: string[]) {
  const router = await visit(...paths)
  let nav!: ReturnType<typeof useAreaNav>
  mount(
    {
      setup() {
        nav = useAreaNav()
        return () => null
      },
    },
    { global: { plugins: [i18n, router] } },
  )
  const names = () => nav.items.value.map((item) => item.routeName)
  const active = () => nav.items.value.filter((item) => item.active).map((item) => item.routeName)
  return {
    nav,
    router,
    names,
    active,
    href: (to: Parameters<typeof router.resolve>[0]) => router.resolve(to).fullPath,
  }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  sessionStorage.clear()
  setActivePinia(createPinia())
  Object.assign(auth, { isAdmin: false, managedEventIds: ['e1', 'e2'], selectedEvent: null })
  badge.pending = 0
})

describe('useAreaNav: the event area', () => {
  it('lists its pages in order, each for the event in the address', async () => {
    const { nav, names, active, href } = await navAt('/app/manage/e2/details')
    expect(nav.area.value).toBe('event')
    expect(names()).toEqual([
      'manage-overview',
      'manage-people',
      'manage-details',
      'manage-hours',
      'manage-locations',
      'manage-map',
    ])
    expect(active()).toEqual(['manage-details'])
    expect(nav.items.value.map((item) => href(item.to))).toEqual([
      '/app/manage/e2',
      '/app/manage/e2/people',
      '/app/manage/e2/details',
      '/app/manage/e2/hours',
      '/app/manage/e2/locations',
      '/app/manage/e2/map',
    ])
  })

  it('has vouchers once the event uses them, and while one is on that page', async () => {
    auth.selectedEvent = event('e1', { voucher_task_count: 1 })
    expect((await navAt('/app/manage/e1')).names()[4]).toBe('manage-vouchers')

    auth.selectedEvent = null
    expect((await navAt('/app/manage/e1')).names()).not.toContain('manage-vouchers')
    const { names, active } = await navAt('/app/manage/e1/vouchers')
    expect(names()).toContain('manage-vouchers')
    expect(active()).toEqual(['manage-vouchers'])
  })

  it('puts the waiting requests on People, with words', async () => {
    const { nav } = await navAt('/app/manage/e1')
    const people = () => nav.items.value.find((item) => item.routeName === 'manage-people')
    expect(people()?.badge).toBe(0)
    useAreaStore().publish({ eventId: 'e1', event: event('e1'), waiting: 2, usesVouchers: false })
    expect(people()).toMatchObject({ badge: 2, badgeLabel: '2 requests waiting' })
  })

  it('has no name until the event is loaded, rather than the selected one’s', async () => {
    auth.selectedEvent = event('e1')
    const { nav } = await navAt('/app/manage/e2')
    expect(nav.title.value).toEqual({ name: null, word: 'Management' })
    useAreaStore().publish({ eventId: 'e2', event: event('e2'), waiting: 0, usesVouchers: false })
    expect(nav.title.value.name).toBe('Event e2')
  })

  it('has nothing to list for an event that does not exist, and a word for its name', async () => {
    const { nav, names } = await navAt('/app/manage/e9')
    useAreaStore().report('e9', 'missing')
    expect(names()).toEqual([])
    expect(nav.title.value.name).toBe('Event')
    // One that only did not load keeps its pages.
    useAreaStore().report('e9', 'failed')
    expect(names()).toContain('manage-people')
    expect(nav.title.value.name).toBe('Event')
  })

  it('names the event the app opens, unless it is over', async () => {
    auth.selectedEvent = event('e1', { name: 'Harvest fair' })
    const { nav } = await navAt('/app/manage/e2')
    expect(nav.back.value.hint).toContain('Harvest fair')
    auth.selectedEvent = event('e1', { name: 'Harvest fair', is_expired: true })
    expect(nav.back.value.hint ?? '').not.toContain('Harvest fair')
  })

  it('tells a superadmin when the event is not one of their own', async () => {
    auth.isAdmin = true
    const { nav, router } = await navAt('/app/manage/e1')
    expect(nav.title.value.word).toBe('Management')
    await router.push('/app/manage/e9')
    expect(nav.title.value.word).toBe('Management · Platform admin')
  })
})

describe('useAreaNav: the platform area', () => {
  it('lists its four pages, with the waiting registrations on Users', async () => {
    badge.pending = 3
    const { nav, names, active } = await navAt('/app/admin/users')
    expect(nav.area.value).toBe('platform')
    expect(names()).toEqual(['admin-overview', 'admin-events', 'admin-users', 'admin-activity'])
    expect(active()).toEqual(['admin-users'])
    expect(nav.items.value[2]).toMatchObject({ badge: 3, badgeLabel: '3 registrations waiting' })
    expect(nav.title.value).toEqual({ name: 'Platform', word: 'WirkSam' })
  })
})

describe('useAreaNav: the way out', () => {
  it('leads to the last everyday page, and says which event is open there', async () => {
    auth.selectedEvent = event('e1', { name: 'Harvest fair' })
    const { nav, router } = await navAt('/app/tasks', '/app/manage/e2')
    expect(nav.back.value).toEqual({
      to: '/app/tasks',
      label: 'Back to the app',
      shortLabel: 'App',
      hint: 'Open there: Harvest fair',
    })
    await router.push('/app/manage/e1')
    expect(nav.back.value.hint).toBeNull()
  })

  it('has no event to name when the app has none open', async () => {
    const { nav } = await navAt('/app/manage/e1')
    expect(nav.back.value).toMatchObject({ to: { name: 'home' }, hint: null })
  })

  it('leads back to the platform when the event was opened from there', async () => {
    auth.selectedEvent = event('e1')
    const { nav, router } = await navAt('/app/admin/events?q=fair', '/app/manage/e2')
    expect(nav.back.value).toEqual({
      to: '/app/admin/events?q=fair',
      label: 'Back to the platform',
      shortLabel: 'Platform',
      hint: null,
    })
    await router.push('/app/admin')
    expect(nav.back.value).toMatchObject({ label: 'Back to the app', hint: null })
  })
})

it('has no menu outside the areas', async () => {
  const { nav } = await navAt('/app/tasks')
  expect(nav.area.value).toBeNull()
  expect(nav.items.value).toEqual([])
})
