// @vitest-environment jsdom
import { reactive } from 'vue'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RouteLocationNormalized, RouteLocationNormalizedLoaded } from 'vue-router'

import router from '@/router'

/**
 * The records of the two admin areas as the app has them, and what the guard in
 * front of them does. The redirects themselves are `lib/__tests__/areas.spec.ts`.
 */

const auth = reactive({
  isAuthenticated: true,
  isActive: true,
  isApproved: true,
  isManager: true,
  roles: [] as string[],
  profile: null as { is_sandbox?: boolean } | null,
  selectedEventId: null as string | null,
  selectedEvent: null as { is_expired: boolean } | null,
  managed: [] as string[],
  canManageEvent: (id: string) => auth.managed.includes(id),
  ensureProfile: vi.fn(),
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/lib/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth-session')>()),
  authSession: { bootstrap: () => Promise.resolve() },
}))

const PLATFORM = ['admin-overview', 'admin-events', 'admin-users', 'admin-activity']
const MANAGE = ['overview', 'people', 'details', 'hours', 'vouchers', 'locations', 'map'].map(
  (section) => `manage-${section}`,
)

describe('the records', () => {
  const names = () =>
    router
      .getRoutes()
      .map((record) => String(record.name ?? ''))
      .filter(Boolean)

  it('has every page of the event area at its address', () => {
    const paths = MANAGE.map((name) => router.resolve({ name, params: { eventId: 'e1' } }).path)
    expect(paths).toEqual([
      '/app/manage/e1',
      '/app/manage/e1/people',
      '/app/manage/e1/details',
      '/app/manage/e1/hours',
      '/app/manage/e1/vouchers',
      '/app/manage/e1/locations',
      '/app/manage/e1/map',
    ])
  })

  it('keeps the platform pages where they were', () => {
    expect(PLATFORM.map((name) => router.resolve({ name }).path)).toEqual([
      '/app/admin',
      '/app/admin/events',
      '/app/admin/users',
      '/app/admin/activity',
    ])
  })

  it('hands the meta of the event area to each of its pages', () => {
    for (const name of MANAGE) {
      const { meta } = router.resolve({ name, params: { eventId: 'e1' } })
      expect(meta, name).toMatchObject({
        area: 'event',
        selectedEventExempt: true,
        section: name.replace('manage-', ''),
        titleKey: `areas.event.nav.${name.replace('manage-', '')}`,
      })
      expect(meta.requiresRole, name).toBeUndefined()
    }
  })

  it('protects every platform page, a future one included', () => {
    const inArea = names().filter((name) => name.startsWith('admin-'))
    expect(inArea.sort()).toEqual([...PLATFORM].sort())
    for (const name of inArea) {
      expect(router.resolve({ name }).meta, name).toMatchObject({
        area: 'platform',
        requiresRole: 'admin',
        selectedEventExempt: true,
      })
    }
  })

  it('keeps one mounted view per event', () => {
    const keyOf = (path: string) => {
      const route = router.resolve(path) as unknown as RouteLocationNormalizedLoaded
      const key = route.meta.routerViewKey
      return typeof key === 'function' ? key(route) : key
    }
    expect(keyOf('/app/manage/e1/people?x=1')).toBe(keyOf('/app/manage/e1'))
    expect(keyOf('/app/manage/e2')).not.toBe(keyOf('/app/manage/e1'))
  })

  it("does not take the platform's prefix for the event area", () => {
    // `useAdminBadgeAutoRefresh` asks for the platform's badge on that prefix.
    const eventArea = router.getRoutes().filter((r) => r.path.startsWith('/app/manage/:eventId'))
    expect(eventArea.filter((r) => r.name).map((r) => r.name)).toHaveLength(MANAGE.length)
    for (const { name } of eventArea) expect(String(name ?? '')).not.toMatch(/^admin-/)
  })

  it('never comes back to a wizard or a page that only passes through', () => {
    for (const path of [
      '/app/events/create',
      '/app/events/clone/e1',
      '/app/events/e1',
      '/app/tasks/create',
      '/app/event-settings/e1',
    ]) {
      expect(router.resolve(path).meta.noReturn, path).toBe(true)
    }
    expect(router.resolve('/app/tasks').meta.noReturn).toBeUndefined()
  })
})

describe('the guard', () => {
  /** Where opening `path` ends, caught before any page is loaded. */
  async function open(path: string): Promise<string> {
    let reached: RouteLocationNormalized | null = null
    const stop = router.beforeEach((to) => {
      reached = to
      return false
    })
    await router.push(path)
    stop()
    return reached!.fullPath
  }

  beforeEach(() => {
    Object.assign(auth, {
      profile: {},
      isManager: true,
      roles: [],
      selectedEventId: 'e1',
      selectedEvent: { is_expired: false },
      managed: ['e1'],
    })
    auth.ensureProfile.mockReset().mockResolvedValue({})
  })

  it('sends an old address on, once and for all', async () => {
    expect(await open('/app/event-settings/e1?tab=people&x=1')).toBe('/app/manage/e1/people?x=1')
  })

  it('opens the area of a finished event, and of one that is not selected', async () => {
    auth.selectedEvent = { is_expired: true }
    expect(await open('/app/event-settings/e1')).toBe('/app/manage/e1/details')

    Object.assign(auth, { selectedEventId: null, selectedEvent: null })
    expect(await open('/app/manage/e1/hours')).toBe('/app/manage/e1/hours')
  })

  it("sends a member from the area to the members' page", async () => {
    auth.managed = []
    expect(await open('/app/manage/e1/people')).toBe('/app/event-settings/e1?tab=people')
  })

  it('opens the platform to superadmins only, with or without an event', async () => {
    Object.assign(auth, { selectedEventId: null, selectedEvent: null })
    expect(await open('/app/admin/users')).toBe('/app/select-event?mode=onboarding')

    auth.roles = ['admin']
    expect(await open('/app/admin/users')).toBe('/app/admin/users')
  })

  it('opens the teams of a named event whatever is selected', async () => {
    auth.selectedEvent = { is_expired: true }
    expect(await open('/app/teams/e2?team=t1')).toBe('/app/teams/e2?team=t1')
    expect(await open('/app/event-settings/e2?tab=teams&team=t1')).toBe('/app/teams/e2?team=t1')
    expect(await open('/app/teams')).toBe('/app/select-event?mode=expired')
  })

  it('lets nobody into an area while the profile cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    auth.profile = null
    auth.ensureProfile.mockRejectedValue(new Error('offline'))

    expect(await open('/app/manage/e1')).toBe('/app/home')
    expect(await open('/app/admin')).toBe('/app/home')
    // Nobody knows yet whose page it is, so the old address stays as it is.
    expect(await open('/app/event-settings/e1')).toBe('/app/event-settings/e1')
  })
})
