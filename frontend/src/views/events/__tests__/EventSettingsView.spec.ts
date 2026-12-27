// @vitest-environment jsdom
import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterView, createMemoryHistory, createRouter } from 'vue-router'

import type { EventRead } from '@/client/types.gen'
import { areaRedirect } from '@/lib/areas'
import i18n from '@/locales/i18n'
import EventSettingsView from '@/views/events/EventSettingsView.vue'

/**
 * The members' page: what the event is and who is in it. Somebody the server
 * says runs the event belongs in its admin area, and must not be sent back and
 * forth while the profile has not caught up.
 */

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

const auth = reactive({
  isManager: false,
  selectedEventId: 'e1' as string | null,
  eventRoles: {} as Record<string, string>,
  canManageEvent: (id: string) => ['owner', 'admin'].includes(auth.eventRoles[id]!),
  isEventMember: (id: string) => id in auth.eventRoles,
  loadProfile: vi.fn(),
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/components/events/EventMembers.vue', () => ({
  default: {
    name: 'EventMembers',
    props: ['eventId', 'members', 'canEdit', 'isOwner', 'hoursByUser'],
    emits: ['updated', 'left'],
    template: '<div data-testid="section-event-members">{{ members.length }}</div>',
  },
}))

const event = (over: Partial<EventRead> = {}) =>
  ({
    id: 'e1',
    name: 'Summer festival',
    start_date: '2027-06-12',
    end_date: '2027-06-14',
    timezone: 'Europe/Berlin',
    visibility: 'private',
    can_manage: false,
    ...over,
  }) as EventRead

let events: Record<string, EventRead | Error>
const page = defineComponent({ render: () => h('p', 'elsewhere') })
let mounted: VueWrapper | null = null

async function open(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/app/event-settings/:eventId?',
        name: 'event-settings',
        component: EventSettingsView,
      },
      ...['people', 'details'].map((section) => ({
        path: `/app/manage/:eventId/${section}`,
        name: `manage-${section}`,
        component: page,
        meta: { area: 'event' as const, section: section as 'people' | 'details' },
      })),
      ...['my-events', 'select-event'].map((name) => ({
        path: `/${name}`,
        name,
        component: page,
      })),
    ],
  })
  router.beforeEach(
    (to) =>
      areaRedirect(to, { canManage: auth.canManageEvent, selectedEventId: auth.selectedEventId }) ??
      true,
  )
  await router.push(path)
  const wrapper = mount(
    { render: () => h(RouterView, { key: String(router.currentRoute.value.name) }) },
    { global: { plugins: [i18n, router] } },
  )
  mounted = wrapper
  await flushPromises()
  return {
    wrapper,
    router,
    has: (id: string) => wrapper.find(`[data-testid="${id}"]`).exists(),
    tabs: () => wrapper.findAll('nav button').map((tab) => tab.attributes('data-testid')),
    path: () => router.currentRoute.value.fullPath,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  i18n.global.locale.value = 'en'
  Object.assign(auth, { isManager: false, selectedEventId: 'e1', eventRoles: { e1: 'member' } })
  auth.loadProfile.mockResolvedValue(null)
  events = { e1: event(), e2: event({ id: 'e2', name: 'Parish fair' }) }
  api.get.mockImplementation(async ({ url }: { url: string }) => {
    const [, id, list] = /^\/events\/([^/]+)(\/members)?$/.exec(url)!
    if (list) return { data: [{ user_id: 'u1' }, { user_id: 'u2' }] }
    const answer = events[id!]!
    if (answer instanceof Error) throw answer
    return { data: answer }
  })
})

afterEach(() => {
  mounted?.unmount()
  mounted = null
})

describe('EventSettingsView', () => {
  it('shows a member what the event is and who is in it, and nothing to manage', async () => {
    const { has, path, tabs, wrapper } = await open('/app/event-settings')
    expect(tabs()).toEqual(['tab-details', 'tab-people'])
    expect(wrapper.text()).toContain('Summer festival')
    expect(has('event-details-summary')).toBe(true)

    await wrapper.get('[data-testid="tab-people"]').trigger('click')
    await flushPromises()
    expect(path()).toBe('/app/event-settings?tab=people')
    const people = wrapper.getComponent({ name: 'EventMembers' })
    expect(people.text()).toBe('2')
    expect(people.props('canEdit')).toBeFalsy()
    // Only what a member may read was asked for.
    expect(api.get.mock.calls.map(([{ url }]) => url)).toEqual(['/events/e1', '/events/e1/members'])
    expect(auth.loadProfile).not.toHaveBeenCalled()
  })

  it.each([
    ['people', 'section-event-members'],
    ['managers', 'section-event-members'],
    ['map', 'event-details-summary'],
  ])('opens an old ?tab=%s on what a member has of it', async (tab, shown) => {
    const { has } = await open(`/app/event-settings/e1?tab=${tab}`)
    expect(has(shown)).toBe(true)
  })

  it('has no people for somebody who is not in the event', async () => {
    auth.eventRoles = {}
    const { has, tabs } = await open('/app/event-settings/e1')
    expect(tabs()).toEqual(['tab-details'])
    expect(has('event-details-summary')).toBe(true)
  })

  it('reads the other event after a switch, and drops the late answer about the first', async () => {
    let late!: (value: { data: EventRead }) => void
    api.get.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
    auth.eventRoles = { e1: 'member', e2: 'member' }
    const { router, wrapper } = await open('/app/event-settings/e1')
    await router.push('/app/event-settings/e2')
    await flushPromises()
    late({ data: event() })
    await flushPromises()
    expect(wrapper.text()).toContain('Parish fair')
    expect(wrapper.text()).not.toContain('Summer festival')
  })

  it.each([
    ['', '/app/manage/e1/details'],
    ['?tab=people', '/app/manage/e1/people'],
  ])('sends somebody who was made an organiser on (%s)', async (query, target) => {
    events.e1 = event({ can_manage: true })
    auth.loadProfile.mockImplementation(async () => {
      auth.eventRoles = { e1: 'admin' }
    })
    const { path } = await open(`/app/event-settings/e1${query}`)
    expect(path()).toBe(target)
    expect(auth.loadProfile).toHaveBeenCalledOnce()
  })

  it('does not go round in circles while the profile does not agree', async () => {
    events.e1 = event({ can_manage: true })
    const { has, path } = await open('/app/event-settings/e1')
    expect(path()).toBe('/app/event-settings/e1')
    expect(auth.loadProfile).toHaveBeenCalledOnce()
    expect(has('event-details-summary')).toBe(true)
  })

  it('stays when the profile cannot be read', async () => {
    events.e1 = event({ can_manage: true })
    auth.loadProfile.mockRejectedValue(new Error('offline'))
    const { has } = await open('/app/event-settings/e1')
    expect(has('event-details-summary')).toBe(true)
  })

  it('opens the people under an address that spells the id differently', async () => {
    events.E1 = event()
    auth.eventRoles = { e1: 'member' }
    const { has, wrapper } = await open('/app/event-settings/E1?tab=people')
    expect(wrapper.getComponent({ name: 'EventMembers' }).text()).toBe('2')
    expect(has('section-event-members')).toBe(true)
  })

  it('moves on without asking when the open event becomes one they run', async () => {
    auth.eventRoles = { e1: 'member', e2: 'owner' }
    events.e2 = event({ id: 'e2', can_manage: true })
    const { path } = await open('/app/event-settings')
    auth.selectedEventId = 'e2'
    await flushPromises()
    expect(path()).toBe('/app/manage/e2/details')
    expect(auth.loadProfile).not.toHaveBeenCalled()
  })

  it('says that there is no such event, or none open, with a way out', async () => {
    events.e1 = Object.assign(new Error('404'), {
      isAxiosError: true,
      response: { status: 404, data: null },
    })
    const unknown = await open('/app/event-settings/e1')
    const link = () => mounted!.get('[data-testid="event-settings-missing"] a').attributes('href')
    expect(link()).toBe('/select-event?mode=switch')
    unknown.wrapper.unmount()

    Object.assign(auth, { selectedEventId: null, isManager: true })
    await open('/app/event-settings')
    expect(link()).toBe('/my-events')
  })

  it('leaves for the picker after leaving the event', async () => {
    const { path, wrapper } = await open('/app/event-settings/e1?tab=people')
    wrapper.getComponent({ name: 'EventMembers' }).vm.$emit('left')
    await flushPromises()
    expect(auth.loadProfile).toHaveBeenCalledOnce()
    expect(path()).toBe('/select-event?mode=switch')
  })
})
