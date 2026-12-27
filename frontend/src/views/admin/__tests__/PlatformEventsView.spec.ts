// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth'

import AssignOwnerDialog from '@/components/admin/platform/AssignOwnerDialog.vue'
import DeleteEventDialog from '@/components/admin/platform/DeleteEventDialog.vue'

import type { AdminEventListResponse, AdminEventRow } from '@/client/types.gen'
import i18n from '@/locales/i18n'
import PlatformEventsView from '@/views/admin/PlatformEventsView.vue'

/**
 * All events, for the superadmin: the chips send `filter`, the search goes
 * into `q` once typing pauses, paging sends `skip`, a row without an active
 * owner says so, featuring replaces the row, and deleting sends the reason and
 * password in the body of the DELETE.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

const route = vi.hoisted(() => ({ name: 'admin-events', query: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => route,
  useRouter: () => router,
}))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast }))

// The page's width decides between the table and the cards; most tests look
// at the table.
const media = vi.hoisted(() => ({ desktop: true }))
vi.mock('@vueuse/core', async (importOriginal) => {
  const { ref } = await import('vue')
  return {
    ...(await importOriginal<typeof import('@vueuse/core')>()),
    useElementSize: () => ({ width: ref(media.desktop ? 1152 : 360), height: ref(0), stop() {} }),
  }
})

function row(over: Partial<AdminEventRow> = {}): AdminEventRow {
  return {
    id: 'e1',
    name: 'Weihnachtsmarkt Altstadt',
    is_featured: false,
    status: 'published',
    time_status: 'running',
    visibility: 'public',
    start_date: '2026-11-28',
    end_date: '2026-12-23',
    timezone: 'Europe/Berlin',
    owner: { user_id: 'u1', label: 'M. Weber', active: true },
    has_active_owner: true,
    member_count: 146,
    slots_total: 100,
    slots_booked: 82,
    booked_percent: 82,
    last_activity_at: '2026-12-21T13:00:00',
    ...over,
  }
}

function listOf(items: AdminEventRow[], total = items.length): { data: AdminEventListResponse } {
  return {
    data: {
      items,
      total,
      skip: 0,
      limit: 25,
      counts: { all: total, running: 9, upcoming: 23, past: 0, no_owner: 2 },
    },
  }
}

/** The row menu, reduced to one button per action. */
const ActionsStub = defineComponent({
  props: { event: { type: Object, required: true }, busy: Boolean },
  emits: ['open', 'toggleFeatured', 'clone', 'assignOwner', 'delete'],
  setup(props, { emit }) {
    return () =>
      h('div', { 'data-testid': 'actions-stub', 'data-busy': String(props.busy) }, [
        h('button', {
          'data-testid': 'stub-feature',
          onClick: () => emit('toggleFeatured', props.event),
        }),
        h('button', { 'data-testid': 'stub-delete', onClick: () => emit('delete', props.event) }),
        h('button', { 'data-testid': 'stub-clone', onClick: () => emit('clone', props.event) }),
        h('button', { 'data-testid': 'stub-open', onClick: () => emit('open', props.event) }),
      ])
  },
})

const passthrough = { template: '<div><slot /></div>' }
const stubs = {
  PlatformEventActions: ActionsStub,
  AssignOwnerDialog: true,
  ListPagination: {
    props: ['page', 'total', 'pageSize'],
    emits: ['update:page'],
    template:
      '<button data-testid="next-page" @click="$emit(\'update:page\', page + 1)">{{ page }}</button>',
  },
  ResponsiveDialog: {
    props: ['open'],
    emits: ['update:open'],
    template: '<div v-if="open" role="dialog"><slot /></div>',
  },
  ResponsiveDialogContent: passthrough,
  ResponsiveDialogHeader: passthrough,
  ResponsiveDialogTitle: passthrough,
  ResponsiveDialogDescription: passthrough,
  ResponsiveDialogBody: passthrough,
  ResponsiveDialogFooter: passthrough,
}

function mountView() {
  return mount(PlatformEventsView, {
    attachTo: document.body,
    global: { plugins: [i18n, createPinia()], stubs },
  })
}

type GetArgs = { url: string; query?: Record<string, unknown> }
const eventCalls = () =>
  api.get.mock.calls.map(([args]) => args as GetArgs).filter((args) => args.url === '/admin/events')
const lastQuery = () => eventCalls().at(-1)?.query

beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
  route.query = {}
  media.desktop = true
  api.get.mockImplementation(({ url }: GetArgs) =>
    Promise.resolve(url === '/admin/reauth' ? { data: { valid_until: null } } : listOf([row()])),
  )
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('PlatformEventsView', () => {
  it('asks for the first page of all events and sums them up', async () => {
    const w = mountView()
    await flushPromises()
    expect(lastQuery()).toEqual({ filter: 'all', skip: 0, limit: 25 })
    expect(w.get('[data-testid="platform-events-summary"]').text()).toBe(
      '1 event · 9 running · 23 upcoming · 2 without an owner',
    )
    const tableRow = w.get('[data-testid="platform-event-row-e1"]')
    expect(tableRow.text()).toContain('Weihnachtsmarkt Altstadt')
    expect(tableRow.text()).toContain('M. Weber')
    expect(tableRow.get('[data-testid="platform-event-booked"]').attributes('title')).toBe(
      '82 of 100 places booked',
    )
    expect(w.get('[data-testid="platform-events-range"]').text()).toBe('1–1 of 1')
  })

  it('opens on the filter the URL names, and a chip sends its filter from page one', async () => {
    route.query = { filter: 'no_owner' }
    const w = mountView()
    await flushPromises()
    expect(lastQuery()).toMatchObject({ filter: 'no_owner' })
    expect(w.get('[data-testid="filter-chip-no_owner"]').attributes('aria-pressed')).toBe('true')

    await w.get('[data-testid="filter-chip-upcoming"]').trigger('click')
    await flushPromises()
    expect(lastQuery()).toEqual({ filter: 'upcoming', skip: 0, limit: 25 })
    expect(router.replace).toHaveBeenCalledWith(
      expect.objectContaining({ query: { filter: 'upcoming' } }),
    )
  })

  it('searches once typing pauses', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const w = mountView()
    await flushPromises()
    const before = eventCalls().length

    await w.get('[data-testid="platform-events-search"] input').setValue('Somm')
    await w.get('[data-testid="platform-events-search"] input').setValue('Sommerfest ')
    vi.advanceTimersByTime(299)
    await flushPromises()
    expect(eventCalls()).toHaveLength(before)

    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(eventCalls()).toHaveLength(before + 1)
    expect(lastQuery()).toEqual({ filter: 'all', q: 'Sommerfest', skip: 0, limit: 25 })
  })

  it('keeps the platform totals under the heading while a search narrows the list', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const w = mountView()
    await flushPromises()
    const totals = '1 event · 9 running · 23 upcoming · 2 without an owner'
    expect(w.get('[data-testid="platform-events-summary"]').text()).toBe(totals)

    api.get.mockResolvedValue({
      data: {
        ...listOf([row()]).data,
        counts: { all: 1, running: 0, upcoming: 1, past: 0, no_owner: 0 },
      },
    })
    await w.get('[data-testid="platform-events-search"] input').setValue('Sommer')
    vi.advanceTimersByTime(300)
    await flushPromises()

    expect(w.get('[data-testid="platform-events-summary"]').text()).toBe(totals)
    // The chips follow the search.
    expect(w.get('[data-testid="filter-chip-running"]').text()).toContain('0')
  })

  it('says what a search found nothing for', async () => {
    route.query = { q: 'Nirgendwo' }
    api.get.mockResolvedValue(listOf([]))
    const w = mountView()
    await flushPromises()
    expect(lastQuery()).toMatchObject({ q: 'Nirgendwo' })
    expect(w.get('[data-testid="platform-events-empty"]').text()).toBe(
      'Nothing found for “Nirgendwo”.',
    )
  })

  it('pages with skip', async () => {
    api.get.mockResolvedValue(listOf([row()], 60))
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="next-page"]').trigger('click')
    await flushPromises()
    expect(lastQuery()).toEqual({ filter: 'all', skip: 25, limit: 25 })
  })

  it('marks a row without an active owner, with the inactive owner under it', async () => {
    api.get.mockResolvedValue(
      listOf([
        row({
          id: 'e2',
          name: 'Sommerfest Nordstadt',
          has_active_owner: false,
          owner: { user_id: 'u2', label: 'J. Hoffmann', active: false },
          booked_percent: null,
          slots_total: 0,
          slots_booked: 0,
        }),
        row({ id: 'e3', name: 'Tafel', has_active_owner: false, owner: null }),
      ]),
    )
    const w = mountView()
    await flushPromises()
    const lost = w.get('[data-testid="platform-event-row-e2"] [data-testid="platform-event-owner"]')
    expect(lost.get('[data-testid="platform-event-no-owner"]').text()).toBe('No active owner')
    expect(lost.text()).toContain('J. Hoffmann, account not active')
    expect(
      w
        .get('[data-testid="platform-event-row-e2"] [data-testid="platform-event-booked"]')
        .attributes('title'),
    ).toBe('No places')
    const none = w.get('[data-testid="platform-event-row-e3"] [data-testid="platform-event-owner"]')
    expect(none.text()).toBe('No active owner')
  })

  it('shows cards where the page is too narrow for the table', async () => {
    media.desktop = false
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid="platform-events-table"]').exists()).toBe(false)
    expect(w.get('[data-testid="platform-events-list"] li').text()).toContain('M. Weber')
  })

  it('features an event and puts the answer in its row', async () => {
    let answer: (value: unknown) => void = () => {}
    api.put.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-feature"]').trigger('click')
    expect(w.get('[data-testid="actions-stub"]').attributes('data-busy')).toBe('true')
    answer({ data: row({ is_featured: true }) })
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith({
      url: '/admin/events/e1/featured',
      body: { is_featured: true },
    })
    expect(w.find('[data-testid="platform-event-featured"]').exists()).toBe(true)
    expect(toast.success).toHaveBeenCalledWith(
      '“Weihnachtsmarkt Altstadt” is now on the home page.',
    )
    expect(w.get('[data-testid="actions-stub"]').attributes('data-busy')).toBe('false')
  })

  it('opens the event’s admin area', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-open"]').trigger('click')
    expect(router.push).toHaveBeenCalledWith({ name: 'manage-overview', params: { eventId: 'e1' } })
  })

  it.each([true, false])('copies any event (table: %s)', async (desktop) => {
    media.desktop = desktop
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-clone"]').trigger('click')
    expect(router.push).toHaveBeenCalledWith({ name: 'event-clone', params: { sourceId: 'e1' } })
  })

  it.each([
    ['the event the app has open', 'e1', 1],
    ['another one', 'e9', 0],
  ])('reads the profile again after deleting %s', async (_, selected, times) => {
    const pinia = createPinia()
    const w = mount(PlatformEventsView, {
      attachTo: document.body,
      global: { plugins: [i18n, pinia], stubs },
    })
    await flushPromises()
    const auth = useAuthStore(pinia)
    auth.profile = { id: 'u1', selected_event_id: selected } as never
    const loadProfile = vi.spyOn(auth, 'loadProfile').mockResolvedValue(null)
    const before = eventCalls().length

    await w.get('[data-testid="stub-delete"]').trigger('click')
    w.findComponent(DeleteEventDialog).vm.$emit('done')
    await flushPromises()
    expect(loadProfile).toHaveBeenCalledTimes(times)
    expect(eventCalls()).toHaveLength(before + 1)
  })

  it('deletes with the reason and password in the body, then loads again', async () => {
    api.delete.mockResolvedValue(undefined)
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-delete"]').trigger('click')
    await flushPromises()

    const dialog = w.get('[data-testid="critical-confirm-dialog"]')
    expect(dialog.text()).toContain('“Weihnachtsmarkt Altstadt” will be deleted.')
    await dialog.get('[data-testid="critical-confirm-reason"]').setValue('Double entry')
    await dialog.get('[data-testid="critical-confirm-password"]').setValue('secret')
    const before = eventCalls().length
    await dialog.get('[data-testid="critical-confirm-submit"]').trigger('click')
    await flushPromises()

    expect(api.delete).toHaveBeenCalledWith({
      url: '/admin/events/e1',
      body: { reason: 'Double entry', password: 'secret' },
    })
    expect(toast.success).toHaveBeenCalledWith('“Weihnachtsmarkt Altstadt” was deleted.')
    expect(eventCalls()).toHaveLength(before + 1)
    expect(w.find('[data-testid="critical-confirm-dialog"]').exists()).toBe(false)
  })

  it('loads the profile again after choosing an owner', async () => {
    // The superadmin may have made themselves owner or lost it; "Manage
    // events" and the members tab pick the route by that role.
    const pinia = createPinia()
    const w = mount(PlatformEventsView, {
      attachTo: document.body,
      global: { plugins: [i18n, pinia], stubs },
    })
    await flushPromises()
    // Created by the page's setup; spied on afterwards.
    const loadProfile = vi.spyOn(useAuthStore(pinia), 'loadProfile').mockResolvedValue(null)

    w.findComponent(AssignOwnerDialog).vm.$emit('done', row({ name: 'Neu' }))
    await flushPromises()

    expect(loadProfile).toHaveBeenCalledOnce()
  })

  it('offers to try again when the list cannot be loaded', async () => {
    api.get.mockRejectedValueOnce(new Error('down'))
    const w = mountView()
    await flushPromises()
    const error = w.get('[data-testid="platform-events-error"]')
    await error.get('button').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="platform-events-error"]').exists()).toBe(false)
    expect(w.find('[data-testid="platform-event-row-e1"]').exists()).toBe(true)
  })
})
