// @vitest-environment jsdom
import { reactive } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type RouteLocationNormalizedLoaded, createMemoryHistory, createRouter } from 'vue-router'

import { useAreaStore } from '@/stores/area'

import type { EventRead } from '@/client/types.gen'
import { createRoutes } from '@/router/routes'

const auth = reactive({
  profile: null as { id: string } | null,
  selectedEvent: null as EventRead | null,
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

const router = createRouter({ history: createMemoryHistory(), routes: createRoutes(() => true) })
const route = (path: string) => router.resolve(path) as unknown as RouteLocationNormalizedLoaded

function event(id: string, more: Partial<EventRead> = {}) {
  return { id, name: `Event ${id}`, ...more } as EventRead
}

/** The store as a freshly loaded page has it; what it kept is in the tab. */
function load() {
  setActivePinia(createPinia())
  return useAreaStore()
}

function visit(store: ReturnType<typeof useAreaStore>, ...paths: string[]) {
  for (const path of paths) store.remember(route(path))
}

beforeEach(() => {
  sessionStorage.clear()
  auth.profile = { id: 'u1' }
  auth.selectedEvent = null
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the way back', () => {
  it('leads from the platform to the last everyday page, query included', () => {
    const store = load()
    visit(store, '/app/tasks?q=bar', '/app/admin', '/app/admin/users')
    expect(store.appPath).toBe('/app/tasks?q=bar')
    expect(store.backTo).toEqual({ kind: 'app', to: '/app/tasks?q=bar' })
  })

  it('leads home when there is no everyday page to go back to', () => {
    const store = load()
    visit(store, '/app/admin')
    expect(store.appPath).toBeNull()
    expect(store.backTo).toEqual({ kind: 'app', to: { name: 'home' } })
  })

  it('leads from an event to the platform page it was opened from', () => {
    const store = load()
    visit(store, '/app/home', '/app/admin/events?q=fest', '/app/manage/e1', '/app/manage/e1/people')
    expect(store.backTo).toEqual({ kind: 'platform', to: '/app/admin/events?q=fest' })

    // Straight on to another event is still the same visit.
    visit(store, '/app/manage/e2')
    expect(store.backTo).toEqual({ kind: 'platform', to: '/app/admin/events?q=fest' })

    // From the platform it is always the app, or the two links would circle.
    visit(store, '/app/admin/events?q=fest')
    expect(store.backTo).toEqual({ kind: 'app', to: '/app/home' })
  })

  it('leads from an event opened in the app back into the app', () => {
    const store = load()
    visit(store, '/app/admin/events', '/app/manage/e1', '/app/events', '/app/manage/e1')
    expect(store.backTo).toEqual({ kind: 'app', to: '/app/events' })
  })

  it('is the one from before after "back" in the browser', () => {
    const store = load()
    const at = (path: string, position: number) => store.remember(route(path), position)
    at('/app/admin/events', 1)
    at('/app/manage/e1', 2)
    at('/app/tasks', 3)
    expect(store.appPath).toBe('/app/tasks')
    at('/app/manage/e1', 2)
    expect(store.backTo).toEqual({ kind: 'platform', to: '/app/admin/events' })

    // Followed anew from the app, it leads back into the app.
    at('/app/tasks', 3)
    at('/app/manage/e1', 4)
    expect(store.backTo).toEqual({ kind: 'app', to: '/app/tasks' })
  })

  it('skips wizards and pages that only pass through', () => {
    const store = load()
    visit(
      store,
      '/app/events',
      '/app/events/clone/e1',
      '/app/event-settings/e2',
      '/app/manage/e2/details',
    )
    expect(store.backTo).toEqual({ kind: 'app', to: '/app/events' })
  })

  it('takes no notice of pages outside the app layout', () => {
    const store = load()
    visit(store, '/app/tasks', '/app/manage/e1', '/login', '/print/events/e1', '/no/such/page')
    expect(store.managedEventId).toBe('e1')
    expect(store.appPath).toBe('/app/tasks')
  })
})

describe('after a reload', () => {
  it('still knows both ways', () => {
    visit(load(), '/app/tasks', '/app/admin/events', '/app/manage/e1/people')

    const store = load()
    visit(store, '/app/manage/e1/people')
    expect(store.backTo).toEqual({ kind: 'platform', to: '/app/admin/events' })

    visit(store, '/app/admin/events')
    expect(store.backTo).toEqual({ kind: 'app', to: '/app/tasks' })
  })

  it('takes an event opened directly as opened from the app', () => {
    visit(load(), '/app/tasks', '/app/admin/events', '/app/manage/e1/people')

    const store = load()
    visit(store, '/app/manage/e2')
    expect(store.backTo).toEqual({ kind: 'app', to: '/app/tasks' })
  })

  it("does not use another account's way back", () => {
    visit(load(), '/app/tasks', '/app/admin/events', '/app/manage/e1')

    auth.profile = { id: 'u2' }
    const store = load()
    visit(store, '/app/manage/e1')
    expect(store.appPath).toBeNull()
    expect(store.backTo).toEqual({ kind: 'app', to: { name: 'home' } })
  })

  it.each(['not json', 'null', '[]', '{"profileId":"u1","appPath":7}'])(
    'copes with %s in the storage',
    (stored) => {
      sessionStorage.setItem('wirksam-areas', stored)
      const store = load()
      visit(store, '/app/admin')
      expect(store.appPath).toBeNull()
    },
  )
})

it('forgets the last account when another one signs in on the same tab', () => {
  const store = load()
  visit(store, '/app/tasks', '/app/manage/e1')
  store.publish({ eventId: 'e1', event: event('e1'), waiting: 3, usesVouchers: true })

  auth.profile = { id: 'u2' }
  visit(store, '/app/manage/e1')
  expect(store.appPath).toBeNull()
  expect(store.managedEvent).toBeNull()
  expect(store.waiting).toBe(0)
})

it('knows the managed event before anybody knows the profile, but keeps no way back', () => {
  auth.profile = null
  const store = load()
  visit(store, '/app/tasks', '/app/manage/e1')
  expect(store.managedEventId).toBe('e1')
  expect(store.backTo).toEqual({ kind: 'app', to: { name: 'home' } })
  expect(sessionStorage.length).toBe(0)
})

it('works without storage until the next reload', () => {
  const blocked = () => {
    throw new DOMException('blocked', 'SecurityError')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)

  const store = load()
  visit(store, '/app/tasks', '/app/admin/events', '/app/manage/e1')
  expect(store.backTo).toEqual({ kind: 'platform', to: '/app/admin/events' })
})

describe('the managed event', () => {
  it('is the one in the address, and none anywhere else', () => {
    const store = load()
    visit(store, '/app/event-settings/e1')
    expect(store.managedEventId).toBeNull()
    visit(store, '/app/manage/e1/people')
    expect(store.managedEventId).toBe('e1')
    visit(store, '/app/admin')
    expect(store.managedEventId).toBeNull()
  })

  it('is the selected event until its page has loaded, if it is that one', () => {
    auth.selectedEvent = event('e1', { pending_request_count: 2, voucher_task_count: 1 })
    const store = load()
    visit(store, '/app/manage/e1')
    expect(store.managedEvent?.name).toBe('Event e1')
    expect(store.waiting).toBe(2)
    expect(store.usesVouchers).toBe(true)

    auth.selectedEvent = event('e1', { voucher_point_count: 1 })
    expect(store.waiting).toBe(0)
    expect(store.usesVouchers).toBe(true)

    // Another event: better no name than the wrong one.
    visit(store, '/app/manage/e2')
    expect(store.managedEvent).toBeNull()
    expect(store.waiting).toBe(0)
    expect(store.usesVouchers).toBe(false)
  })

  it('is what its page publishes, over the selected copy', () => {
    auth.selectedEvent = event('e1', { pending_request_count: 2, voucher_task_count: 1 })
    const store = load()
    visit(store, '/app/manage/e1')
    store.publish({
      eventId: 'e1',
      event: event('e1', { name: 'Renamed' }),
      waiting: 0,
      usesVouchers: false,
    })
    expect(store.managedEvent?.name).toBe('Renamed')
    expect(store.waiting).toBe(0)
    expect(store.usesVouchers).toBe(false)
  })

  it('is not replaced by a late answer about another event', () => {
    const store = load()
    visit(store, '/app/manage/e1', '/app/manage/e2')
    const e1 = { eventId: 'e1', event: event('e1'), waiting: 5, usesVouchers: true }
    store.publish(e1)
    expect(store.managedEvent).toBeNull()

    store.publish({ eventId: 'e2', event: event('e2'), waiting: 1, usesVouchers: false })
    store.publish(e1)
    expect(store.managedEvent?.id).toBe('e2')
    expect(store.waiting).toBe(1)
  })

  it('can be missing, or have failed to load, which ends with its page', () => {
    auth.selectedEvent = event('e1')
    const store = load()
    visit(store, '/app/manage/e1')
    store.report('e1', 'failed')
    expect(store.problem).toBe('failed')
    // A name known from elsewhere is still its name.
    expect(store.managedEvent?.id).toBe('e1')
    store.report('e1', 'missing')
    expect(store.managedEvent).toBeNull()

    store.publish({ eventId: 'e1', event: event('e1'), waiting: 0, usesVouchers: false })
    expect(store.problem).toBeNull()
    store.report('e1', 'missing')
    store.unpublish('e1')
    expect(store.problem).toBeNull()

    // A late answer about an event one has left.
    visit(store, '/app/manage/e2')
    store.report('e1', 'missing')
    expect(store.problem).toBeNull()
  })

  it('is given up only by its own page', () => {
    const store = load()
    visit(store, '/app/manage/e2')
    store.publish({ eventId: 'e2', event: event('e2'), waiting: 1, usesVouchers: false })

    store.unpublish('e1')
    expect(store.managedEvent?.id).toBe('e2')
    store.unpublish('e2')
    expect(store.managedEvent).toBeNull()
  })
})
