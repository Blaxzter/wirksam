// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Router } from 'vue-router'

import { useAreaStore } from '@/stores/area'

import EventManageOverview from '@/components/events/EventManageOverview.vue'
import { visit } from '@/components/navigation/__tests__/area-routes'

import type { EventInvitationRead, EventRead, TaskRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * The overview says what an event needs in its phase, and leads to the task
 * list and the task form only when they would show this very event.
 */

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: {}, selectedEvent: null }) }))

let router: Router

const event = (over: Partial<EventRead> = {}) =>
  ({
    id: 'e1',
    name: 'Summer festival',
    start_date: '2027-06-12',
    end_date: '2027-06-14',
    status: 'published',
    visibility: 'private',
    member_count: 5,
    is_expired: false,
    ...over,
  }) as EventRead
const task = (status: TaskRead['status']) => ({ id: status, status }) as TaskRead
const THIS = { id: 'e1', name: 'Summer festival' }

type Props = InstanceType<typeof EventManageOverview>['$props']
function mountOverview(over: Partial<Props> = {}) {
  // As the view does it; the pages come from the area's menu.
  useAreaStore().publish({
    eventId: 'e1',
    event: over.event ?? event(),
    waiting: 0,
    usesVouchers: over.usesVouchers ?? false,
  })
  const w = mount(EventManageOverview, {
    props: {
      event: event(),
      tasks: [task('published')],
      invitations: [],
      joinRequests: [],
      usesVouchers: false,
      selectedEvent: THIS,
      isMember: true,
      ...over,
    },
    global: { plugins: [i18n, router] },
  })
  const find = (id: string) => w.find(`[data-testid="${id}"]`)
  return {
    w,
    find,
    has: (id: string) => find(id).exists(),
    href: (id: string) => find(id).attributes('href'),
    said: (id: string) => find(id).text().replace(/\s+/g, ' '),
    /** The rows whose test id starts so, in order. */
    ids: (prefix: string) =>
      w.findAll(`[data-testid^="${prefix}"]`).map((row) => row.attributes('data-testid')),
  }
}

beforeEach(async () => {
  i18n.global.locale.value = 'en'
  sessionStorage.clear()
  setActivePinia(createPinia())
  router = await visit('/app/manage/e1')
})

describe('EventManageOverview', () => {
  it('starts with when, in what state, for whom and how many', () => {
    const { w } = mountOverview()
    const line = w.get('p').text()
    expect(line).toContain('2027')
    expect(line).toContain('Published')
    expect(line).toContain('Private')
    expect(line).toContain('5 people')
  })

  it('says so when nothing is waiting, and has no set-up list for a finished set-up', () => {
    const { w, has, ids } = mountOverview()
    expect(has('overview-nothing-waiting')).toBe(true)
    expect(ids('overview-waiting-')).toEqual([])
    expect(ids('overview-step-')).toEqual([])
    expect(ids('overview-after-')).toEqual([])
    expect(w.text()).not.toContain('Still to set up')
  })

  it('does not claim that nothing is waiting when the requests did not load', async () => {
    const { w, has, find, ids } = mountOverview({
      requestsFailed: true,
      event: event({ pending_team_request_count: 1 }),
    })
    expect(has('overview-nothing-waiting')).toBe(false)
    expect(find('overview-requests-failed').text()).toContain('could not be loaded')
    // What is known still shows.
    expect(ids('overview-waiting-')).toEqual(['overview-waiting-teams'])
    await find('load-error-retry').trigger('click')
    expect(w.emitted('retryRequests')).toHaveLength(1)

    expect(mountOverview({ requestsFailed: true }).has('overview-nothing-waiting')).toBe(false)
  })

  it('leads each waiting row to where it is dealt with', () => {
    const { has, href, ids, said } = mountOverview({
      event: event({ pending_team_request_count: 1 }),
      joinRequests: [{ id: 'r1' }, { id: 'r2' }] as Props['joinRequests'],
      tasks: [task('draft')],
    })
    expect(ids('overview-waiting-')).toEqual([
      'overview-waiting-requests',
      'overview-waiting-teams',
      'overview-waiting-drafts',
    ])
    expect(said('overview-waiting-requests')).toBe('2 requests to join')
    expect(said('overview-waiting-teams')).toBe('1 team request')
    expect(href('overview-waiting-requests')).toBe('/app/manage/e1/people')
    expect(href('overview-waiting-teams')).toBe('/app/teams/e1')
    expect(href('overview-waiting-drafts')).toBe('/app/tasks')
    expect(has('overview-nothing-waiting')).toBe(false)
  })

  it('takes a new draft event through its three steps', () => {
    const { w, find, href, said } = mountOverview({
      event: event({ status: 'draft', member_count: 1 }),
      tasks: [task('draft')],
    })
    expect(w.text()).toContain('1 of 3 done')
    expect(find('overview-step-publish').attributes('data-done')).toBe('false')
    expect(href('overview-step-publish')).toBe('/app/manage/e1/details')
    expect(href('overview-step-people')).toBe('/app/manage/e1/people')
    // Done: ticked, said aloud, and nothing left to click.
    expect(find('overview-step-task').attributes('data-done')).toBe('true')
    expect(said('overview-step-task')).toBe('Create the first task (done)')
    expect(find('overview-step-task').element.tagName).toBe('DIV')
  })

  it('counts an open invitation as having invited people, an expired one not', () => {
    const invited = (expires_at: string) =>
      mountOverview({
        event: event({ status: 'draft', member_count: 1 }),
        invitations: [{ id: 'i1', expires_at }] as EventInvitationRead[],
      })
        .find('overview-step-people')
        .attributes('data-done')
    expect(invited('2999-01-01T00:00:00')).toBe('true')
    expect(invited('2020-01-01T00:00:00')).toBe('false')
  })

  it('creates the first task here only while the app has this event open', () => {
    const here = mountOverview({ tasks: [] })
    expect(here.href('overview-step-task')).toBe('/app/tasks/create')
    expect(here.said('overview-step-task')).not.toContain('Opens this event in the app.')
    expect(here.has('overview-other-event')).toBe(false)

    const elsewhere = mountOverview({ tasks: [], selectedEvent: { id: 'e2', name: 'Parish fair' } })
    expect(elsewhere.href('overview-step-task')).toBe('/app/events/e1')
    expect(elsewhere.said('overview-step-task')).toContain('Opens this event in the app.')
  })

  it('names the event the app has open instead, and offers to open this one', () => {
    const { has, href, said } = mountOverview({
      selectedEvent: { id: 'e2', name: 'Parish fair' },
      tasks: [task('draft')],
    })
    expect(said('overview-other-event')).toContain('The app currently has “Parish fair” open.')
    expect(href('btn-open-in-app')).toBe('/app/events/e1')
    expect(has('overview-waiting-drafts')).toBe(false)

    expect(mountOverview({ selectedEvent: null }).said('overview-other-event')).toContain(
      'The app has no event open right now.',
    )
  })

  it('does not name an event that is over as the one the app has open', () => {
    const { said } = mountOverview({
      selectedEvent: { id: 'e2', name: 'Parish fair', is_expired: true },
    })
    expect(said('overview-other-event')).toContain('The app has no event open right now.')
    expect(said('overview-other-event')).not.toContain('Parish fair')
  })

  it('does not offer to open an event that is over, or that one is not in', () => {
    const over = { selectedEvent: null, event: event({ is_expired: true }) }
    expect(mountOverview(over).has('overview-other-event')).toBe(false)
    expect(
      mountOverview({ selectedEvent: null, isMember: false }).has('overview-other-event'),
    ).toBe(false)
  })

  it('turns to what is left to do once the event is over', () => {
    const { href, ids } = mountOverview({
      event: event({ is_expired: true, status: 'draft', member_count: 1 }),
      usesVouchers: true,
    })
    expect(ids('overview-step-')).toEqual([])
    expect(href('overview-after-hours')).toBe('/app/manage/e1/hours')
    expect(href('overview-after-vouchers')).toBe('/app/manage/e1/vouchers')
    expect(href('overview-after-clone')).toBe('/app/events/clone/e1')
  })

  it('lists the other pages, the vouchers only for an event that has some', () => {
    const without = mountOverview().ids('overview-page-')
    expect(without).toEqual(
      ['people', 'details', 'hours', 'locations', 'map'].map((s) => `overview-page-manage-${s}`),
    )
    const { href, ids } = mountOverview({ usesVouchers: true })
    expect(ids('overview-page-')).toContain('overview-page-manage-vouchers')
    expect(href('overview-page-manage-locations')).toBe('/app/manage/e1/locations')
  })

  it('shows each page with its icon, its name and what it is for', () => {
    const { find, said } = mountOverview()
    expect(find('overview-page-manage-hours').find('svg.lucide-clock').exists()).toBe(true)
    expect(said('overview-page-manage-hours')).toBe('Hours Who helped for how many hours.')
  })
})
