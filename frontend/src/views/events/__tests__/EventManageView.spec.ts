// @vitest-environment jsdom
import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'

import { parseDate } from '@internationalized/date'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterView, createMemoryHistory, createRouter } from 'vue-router'

import { useAreaStore } from '@/stores/area'
import { useDialogStore } from '@/stores/dialog'
import { useNotificationStore } from '@/stores/notification'

import type { EventRead } from '@/client/types.gen'
import { areaRedirect, manageRoute } from '@/lib/areas'
import i18n from '@/locales/i18n'
import EventManageView from '@/views/events/EventManageView.vue'

/**
 * The pages of one event's admin area are one mounted view: loaded once, with
 * everything typed kept from page to page, and the menus told what it knows.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useAuth', () => ({ useAuth: () => ({ isAuthenticated: { value: true } }) }))

const auth = reactive({
  profile: { id: 'u1' },
  isAdmin: false,
  selectedEventId: 'e1' as string | null,
  selectedEvent: null as { id: string; name: string } | null,
  eventRoles: {} as Record<string, string>,
  canManageEvent: (id: string) => auth.isAdmin || ['owner', 'admin'].includes(auth.eventRoles[id]!),
  isEventOwner: (id: string) => auth.eventRoles[id] === 'owner',
  ownsOnlyAsSuperadmin: () => false,
  loadProfile: vi.fn(),
  refreshSelectedEvent: vi.fn(),
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

// The parts with requests or canvases of their own; the forms stay real.
const { part } = await vi.hoisted(async () => {
  const { defineComponent, h } = await import('vue')
  const part = (id: string, emits: string[] = ['update:modelValue']) => ({
    default: defineComponent({
      name: id,
      inheritAttrs: false,
      emits,
      setup: () => () => h('div', { 'data-testid': id }),
    }),
  })
  return { part }
})
vi.mock('@/components/events/EventAppearanceSettings.vue', () => part('appearance', ['updated']))
vi.mock('@/components/events/EventMembers.vue', () => part('members', ['updated', 'left']))
vi.mock('@/components/events/EventJoinRequests.vue', () => part('requests', ['updated']))
vi.mock('@/components/events/EventHours.vue', () => part('hours', ['updated']))
vi.mock('@/components/events/EventVouchers.vue', () => part('voucher-people'))
vi.mock('@/components/locations/EventLocations.vue', () => part('locations'))
vi.mock('@/components/venue-map/VenueMapEditor.vue', () => part('map-editor'))
vi.mock('@/components/ui/date-picker', () => ({ DatePicker: part('date').default }))
vi.mock('@/components/ui/time-picker', () => ({ TimePicker: part('time').default }))
vi.mock('@/components/events/EventTimezonePicker.vue', () => part('timezone'))

const event = (over: Partial<EventRead> = {}) =>
  ({
    id: 'e1',
    name: 'Summer festival',
    description: null,
    start_date: '2027-06-12',
    end_date: '2027-06-14',
    timezone: 'Europe/Berlin',
    status: 'published',
    visibility: 'private',
    member_count: 1,
    can_manage: true,
    is_expired: false,
    ...over,
  }) as EventRead

const person = (id: string) => ({ user_id: id, name: id, email: `${id}@example.com` })
/** What the server answers, by the end of the address; an Error is thrown. */
let answers: Record<string, unknown>

const page = defineComponent({ render: () => h('p', 'elsewhere') })

let mounted: VueWrapper | null = null
async function open(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/app/manage/:eventId',
        meta: { area: 'event' },
        children: (
          ['overview', 'people', 'details', 'hours', 'vouchers', 'locations', 'map'] as const
        ).map((section) => ({
          path: section === 'overview' ? '' : section,
          name: `manage-${section}`,
          component: EventManageView,
          meta: { section },
        })),
      },
      { path: '/app/event-settings/:eventId?', name: 'event-settings', component: page },
      { path: '/:rest(.*)*', component: page },
      // Names the page links to.
      ...['tasks', 'task-create', 'event-open', 'event-clone', 'teams'].map((name) => ({
        path: `/${name}/:eventId?/:sourceId?`,
        name,
        component: page,
      })),
      ...['my-events', 'admin-events', 'select-event'].map((name) => ({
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
  // As the layout does it: one view per event, and the store told every route.
  const area = useAreaStore()
  router.afterEach((to) =>
    area.remember({ ...to, matched: [{ name: 'postauth-layout' }] } as never),
  )
  area.remember({ ...router.currentRoute.value, matched: [{ name: 'postauth-layout' }] } as never)
  const wrapper = mount(
    defineComponent({
      render: () => h(RouterView, { key: String(router.currentRoute.value.params.eventId) }),
    }),
    { attachTo: document.body, global: { plugins: [i18n, router] } },
  )
  mounted = wrapper
  await flushPromises()
  const find = (id: string) => wrapper.find<HTMLElement>(`[data-testid="${id}"]`)
  return {
    wrapper,
    router,
    area,
    find,
    has: (id: string) => find(id).exists(),
    heading: () => find('page-heading'),
    nameField: () => wrapper.find<HTMLInputElement>('#event-name'),
    part: (name: string) => wrapper.getComponent({ name }),
    /** Navigation, render, and the frame the view waits for. */
    go: async (to: Parameters<typeof router.push>[0]) => {
      await router.push(to)
      await flushPromises()
      await new Promise((resolve) => setTimeout(resolve, 50))
    },
    path: () => router.currentRoute.value.fullPath,
  }
}

const requests = (end: string) => api.get.mock.calls.filter(([{ url }]) => url.endsWith(end)).length

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  setActivePinia(createPinia())
  i18n.global.locale.value = 'en'
  Object.assign(auth, {
    isAdmin: false,
    selectedEventId: 'e1',
    selectedEvent: { id: 'e1', name: 'Summer festival' },
    eventRoles: { e1: 'owner', e2: 'owner' },
  })
  auth.loadProfile.mockResolvedValue(null)
  answers = {
    '/events/e1': event(),
    '/events/e2': event({ id: 'e2', name: 'Parish fair' }),
    '/tasks/': { items: [] },
    '/members': [person('u1')],
    '/join-requests': [],
    '/invitations': [],
    '/hours': [],
    '/task-date-bounds': { earliest_start: null, latest_end: null },
  }
  api.get.mockImplementation(async ({ url }: { url: string }) => {
    const end = Object.keys(answers).find((key) => url.endsWith(key))
    const answer = end ? answers[end] : undefined
    if (answer === undefined || answer instanceof Error) throw answer ?? new Error(url)
    return { data: answer }
  })
})

afterEach(() => {
  mounted?.unmount()
  mounted = null
  document.body.innerHTML = ''
})

const failure = (status: number) =>
  Object.assign(new Error(String(status)), { isAxiosError: true, response: { status, data: null } })

describe('EventManageView', () => {
  it('shows each page under its own heading, from one load', async () => {
    const { go, has, heading } = await open('/app/manage/e1')
    expect(heading().text()).toBe('Overview')
    expect(has('manage-overview')).toBe(true)

    const pages = [
      ['people', 'People', 'requests'],
      ['details', 'Details', 'appearance'],
      ['hours', 'Hours', 'hours'],
      ['locations', 'Locations', 'locations'],
      ['map', 'Map', 'map-editor'],
    ] as const
    for (const [section, title, content] of pages) {
      await go(manageRoute('e1', section))
      expect(heading().text()).toBe(title)
      expect(has(content)).toBe(true)
      expect(has('manage-overview')).toBe(false)
    }
    // People asks once more who is waiting; everything else is from the one load.
    expect(requests('/join-requests')).toBe(2)
    expect(requests('/events/e1')).toBe(1)
    expect(requests('/tasks/')).toBe(1)
    expect(requests('/members')).toBe(1)
    expect(requests('/invitations')).toBe(1)
    expect(requests('/hours')).toBe(1)
  })

  it('sees somebody who asks to join meanwhile', async () => {
    const { area, find, go } = await open('/app/manage/e1')
    expect(area.waiting).toBe(0)

    // The bell rings: a notification that something is waiting.
    answers['/join-requests'] = [{ id: 'r1' }]
    answers['/events/e1'] = event({ pending_request_count: 1 })
    useNotificationStore().unreadCount += 1
    await flushPromises()
    expect(area.waiting).toBe(1)
    expect(find('overview-waiting-requests').text().replace(/\s+/g, ' ')).toBe('1 request to join')

    // Without one, opening People is enough.
    answers['/join-requests'] = [{ id: 'r1' }, { id: 'r2' }]
    await go(manageRoute('e1', 'people'))
    expect(area.waiting).toBe(2)
  })

  it('keeps the requests it has when asking again fails', async () => {
    answers['/join-requests'] = [{ id: 'r1' }]
    const { area, go, has } = await open('/app/manage/e1')
    answers['/join-requests'] = failure(500)
    await go(manageRoute('e1', 'people'))
    expect(has('join-requests-failed')).toBe(false)
    expect(has('requests')).toBe(true)
    expect(area.waiting).toBe(1)
  })

  it.each([
    ['people', 'members', '/members', 'members-failed'],
    ['hours', 'hours', '/hours', 'hours-failed'],
  ] as const)(
    'says on %s that %s did not load, and keeps the focus on the page',
    async (section, content, address, error) => {
      answers[address] = failure(500)
      const { find, has, heading } = await open(`/app/manage/e1/${section}`)
      expect(has(content)).toBe(false)

      answers[address] = [person('u1')]
      const again = find(error).get<HTMLElement>('button')
      again.element.focus()
      await again.trigger('click')
      await flushPromises()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(has(error)).toBe(false)
      expect(has(content)).toBe(true)
      expect(document.activeElement).toBe(heading().element)
    },
  )

  it('keeps the addresses typed for an invitation while the list does not load', async () => {
    answers['/invitations'] = failure(500)
    const { find, has } = await open('/app/manage/e1/people')
    expect(has('invitations-failed')).toBe(true)
    answers['/invitations'] = []
    await find('invitations-failed').get('button').trigger('click')
    await flushPromises()
    expect(has('invitations-failed')).toBe(false)
    expect(find('manage-section-people').find('textarea').isVisible()).toBe(true)
  })

  it('keeps everything typed while only the page changes', async () => {
    const { find, go, nameField, router } = await open('/app/manage/e1/details')
    await nameField().setValue('Autumn festival')
    await go(manageRoute('e1', 'people'))
    expect(router.currentRoute.value.name).toBe('manage-people')
    expect(useDialogStore().dialog.isOpen).toBe(false)
    expect(find('manage-section-details').isVisible()).toBe(false)
    await find('manage-section-people').get('textarea').setValue('anna@example.com')

    await go(manageRoute('e1', 'details'))
    expect(find('manage-section-details').isVisible()).toBe(true)
    expect(nameField().element.value).toBe('Autumn festival')
    await go(manageRoute('e1', 'people'))
    expect(find('manage-section-people').get('textarea').element.value).toBe('anna@example.com')
  })

  it.each([
    ['another page', '/app/tasks'],
    ['another event', '/app/manage/e2/details'],
  ])('asks before something typed is lost to %s', async (_, to) => {
    const { nameField, path, router } = await open('/app/manage/e1/details')
    await nameField().setValue('Autumn festival')
    const leaving = router.push(to)
    await flushPromises()
    expect(useDialogStore().dialog.isOpen).toBe(true)
    useDialogStore().close()
    await leaving
    expect(path()).toBe('/app/manage/e1/details')
  })

  it('takes a change over without replacing the event the forms work on', async () => {
    const { nameField, part } = await open('/app/manage/e1/details')
    const form = part('EventEditForm')
    const before = form.props('event')
    await nameField().setValue('Autumn festival')
    const startDate = part('date')
    startDate.vm.$emit('update:modelValue', parseDate('2027-06-11'))
    part('appearance').vm.$emit('updated', event({ primary_color: 'red' }))
    await flushPromises()
    expect(String(startDate.vm.$attrs.modelValue)).toBe('2027-06-11')
    expect(form.props('event')).toBe(before)
    expect(form.props('event')).toMatchObject({ primary_color: 'red' })
    expect(nameField().element.value).toBe('Autumn festival')
  })

  it('tells the menus the event and its count once all is loaded, and until it leaves', async () => {
    auth.selectedEventId = 'e9'
    auth.selectedEvent = { id: 'e9', name: 'Something else' }
    answers['/join-requests'] = [{ id: 'r1' }, { id: 'r2' }]
    answers['/tasks/'] = { items: [{ id: 't1', status: 'draft', is_voucher_point: true }] }
    const { area, go, part } = await open('/app/manage/e1/people')
    expect(area.managedEvent?.name).toBe('Summer festival')
    expect(area.waiting).toBe(2)
    expect(area.usesVouchers).toBe(true)

    // One accepted: the count goes down at once, the overview counts one more.
    answers['/join-requests'] = [{ id: 'r2' }]
    answers['/members'] = [person('u1'), person('u2')]
    part('requests').vm.$emit('updated')
    await flushPromises()
    expect(area.waiting).toBe(1)
    expect(area.managedEvent?.member_count).toBe(2)
    expect(auth.refreshSelectedEvent).toHaveBeenCalledWith('e1')

    await go('/app/tasks')
    expect(area.managedEvent).toBeNull()
  })

  it('says when the requests did not load, on the overview and on People, until they do', async () => {
    answers['/events/e1'] = event({ pending_request_count: 2 })
    answers['/join-requests'] = failure(500)
    const { area, find, go, has } = await open('/app/manage/e1')
    expect(has('overview-nothing-waiting')).toBe(false)
    expect(has('overview-requests-failed')).toBe(true)
    // The menu keeps the number the event came with.
    expect(area.waiting).toBe(2)
    await go(manageRoute('e1', 'people'))
    expect(has('requests')).toBe(false)

    answers['/join-requests'] = [{ id: 'r1' }]
    await find('join-requests-failed').get('button').trigger('click')
    await flushPromises()
    expect(has('join-requests-failed')).toBe(false)
    expect(has('requests')).toBe(true)
    expect(area.waiting).toBe(1)
    await go(manageRoute('e1'))
    expect(find('overview-waiting-requests').text().replace(/\s+/g, ' ')).toBe('1 request to join')
  })

  it('has rules and people on the vouchers page only for an event with vouchers', async () => {
    const without = await open('/app/manage/e1/vouchers')
    expect(without.heading().text()).toBe('Vouchers')
    expect(without.find('vouchers-unused').text()).toContain('No vouchers yet')
    expect(without.has('voucher-people')).toBe(false)
    without.wrapper.unmount()

    answers['/events/e1'] = event({ voucher_task_count: 1 })
    const used = await open('/app/manage/e1/vouchers')
    expect(used.has('vouchers-unused')).toBe(false)
    expect(used.has('voucher-people')).toBe(true)
  })

  it('moves the focus to the heading when the link that was followed is gone', async () => {
    const { find, heading } = await open('/app/manage/e1')
    const link = find('overview-page-manage-hours')
    link.element.focus()
    await link.trigger('click')
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(heading().text()).toBe('Hours')
    expect(document.activeElement).toBe(heading().element)
  })

  it.each([404, 422])(
    'says that there is no such event on a %i, with a way out',
    async (status) => {
      answers['/events/e1'] = failure(status)
      const { area, find } = await open('/app/manage/e1/people')
      expect(area.problem).toBe('missing')
      expect(find('event-settings-missing').get('a').attributes('href')).toBe('/my-events')
    },
  )

  it('shows a superadmin the way to all events instead', async () => {
    auth.isAdmin = true
    answers['/events/e1'] = failure(404)
    const { find } = await open('/app/manage/e1')
    expect(find('event-settings-missing').get('a').attributes('href')).toBe('/admin-events')
  })

  it('offers to try again when loading fails otherwise', async () => {
    answers['/events/e1'] = failure(500)
    const { area, has, wrapper } = await open('/app/manage/e1')
    expect(has('event-settings-missing')).toBe(false)
    expect(area.problem).toBe('failed')
    answers['/events/e1'] = event()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(has('manage-overview')).toBe(true)
    expect(area.problem).toBeNull()
  })

  it("sends somebody who no longer runs the event to the members' page, once", async () => {
    answers['/events/e1'] = event({ can_manage: false })
    auth.loadProfile.mockImplementation(async () => {
      auth.eventRoles = { e1: 'member' }
    })
    const { has, path } = await open('/app/manage/e1/people')
    expect(path()).toBe('/app/event-settings/e1?tab=people')
    expect(auth.loadProfile).toHaveBeenCalledOnce()
    expect(requests('/invitations')).toBe(0)
    expect(has('page-heading')).toBe(false)
  })

  it('stays put while the profile still says otherwise, or cannot be read', async () => {
    answers['/events/e1'] = event({ can_manage: false })
    auth.loadProfile.mockRejectedValue(new Error('offline'))
    const { has, path } = await open('/app/manage/e1/details')
    expect(path()).toBe('/app/manage/e1/details')
    expect(auth.loadProfile).toHaveBeenCalledOnce()
    expect(has('manage-section-details')).toBe(true)
  })

  it('pulls nobody back who has already moved on', async () => {
    let answer!: () => void
    answers['/events/e1'] = event({ can_manage: false })
    auth.loadProfile.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          answer = () => {
            auth.eventRoles = { e1: 'member' }
            resolve()
          }
        }),
    )
    const { go, path } = await open('/app/manage/e1')
    await go('/app/tasks')
    answer()
    await flushPromises()
    expect(path()).toBe('/app/tasks')
  })

  it('leaves for the picker after leaving the event', async () => {
    const { part, path } = await open('/app/manage/e1/people')
    part('members').vm.$emit('left')
    await flushPromises()
    expect(auth.loadProfile).toHaveBeenCalledOnce()
    expect(path()).toBe('/select-event?mode=switch')
  })
})
