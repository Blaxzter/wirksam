// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { EventListResponse, EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'
import AdminEventsView from '@/views/admin/AdminEventsView.vue'

/**
 * Deleting from "Manage events": the owner confirms once and the owner's route
 * deletes; a superadmin on an event they do not own is refused there, so they
 * get the critical confirmation and the platform route instead.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

const dialog = vi.hoisted(() => ({ confirmDestructive: vi.fn() }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => dialog }))

/** The wide layout, a table; below 1280 px the events are cards. */
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useMediaQuery: () => ref(true),
}))

vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push: vi.fn() }),
}))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast }))

/** Event ids the signed-in superadmin holds only through the platform role. */
const auth = vi.hoisted(() => ({ platformOnly: new Set<string>(), isAdmin: true }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    selectedEventId: null,
    isAdmin: auth.isAdmin,
    canManageEvent: () => true,
    ownsOnlyAsSuperadmin: (eventId: string) => auth.platformOnly.has(eventId),
  }),
}))

function event(over: Partial<EventRead> = {}): EventRead {
  return {
    id: 'e1',
    name: 'Sommerfest',
    start_date: '2027-06-10',
    end_date: '2027-06-12',
    status: 'published',
    visibility: 'public',
    is_expired: false,
    is_featured: false,
    my_role: 'owner',
    ...over,
  } as EventRead
}

/** The table row, reduced to its delete button. */
const RowStub = defineComponent({
  props: { event: { type: Object, required: true } },
  emits: ['delete'],
  setup(props, { emit }) {
    return () =>
      h('button', {
        'data-testid': `stub-delete-${(props.event as EventRead).id}`,
        onClick: () => emit('delete', props.event),
      })
  },
})

const passthrough = { template: '<div><slot /></div>' }
const stubs = {
  AdminEventRow: RowStub,
  DateRangePicker: true,
  ListPagination: true,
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

type GetArgs = { url: string; query?: Record<string, unknown> }
const listCalls = () =>
  api.get.mock.calls.map(([args]) => args as GetArgs).filter((args) => args.url === '/events/')

function mountView() {
  return mount(AdminEventsView, { attachTo: document.body, global: { plugins: [i18n], stubs } })
}

beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
  auth.platformOnly = new Set()
  auth.isAdmin = true
  const list: EventListResponse = {
    items: [event(), event({ id: 'e2', name: 'Fremdes Fest', my_role: 'owner' })],
    total: 2,
  } as EventListResponse
  api.get.mockImplementation(({ url }: GetArgs) =>
    Promise.resolve(url === '/admin/reauth' ? { data: { valid_until: null } } : { data: list }),
  )
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminEventsView – deleting', () => {
  it('lets an owner delete after one confirmation, through the owner’s route', async () => {
    dialog.confirmDestructive.mockResolvedValue(true)
    api.delete.mockResolvedValue(undefined)
    const w = mountView()
    await flushPromises()
    const before = listCalls().length

    await w.get('[data-testid="stub-delete-e1"]').trigger('click')
    await flushPromises()

    expect(dialog.confirmDestructive).toHaveBeenCalledOnce()
    expect(api.delete).toHaveBeenCalledWith({ url: '/events/e1' })
    expect(w.find('[data-testid="critical-confirm-dialog"]').exists()).toBe(false)
    expect(listCalls()).toHaveLength(before + 1)
  })

  it('deletes nothing when the owner says no', async () => {
    dialog.confirmDestructive.mockResolvedValue(false)
    const w = mountView()
    await flushPromises()

    await w.get('[data-testid="stub-delete-e1"]').trigger('click')
    await flushPromises()

    expect(api.delete).not.toHaveBeenCalled()
  })

  it('sends a superadmin who does not own the event through the critical confirmation', async () => {
    auth.platformOnly = new Set(['e2'])
    api.delete.mockResolvedValue(undefined)
    const w = mountView()
    await flushPromises()
    const before = listCalls().length

    await w.get('[data-testid="stub-delete-e2"]').trigger('click')
    await flushPromises()

    expect(dialog.confirmDestructive).not.toHaveBeenCalled()
    const critical = w.get('[data-testid="critical-confirm-dialog"]')
    expect(critical.text()).toContain('“Fremdes Fest” will be deleted.')
    expect(api.delete).not.toHaveBeenCalled()

    await critical.get('[data-testid="critical-confirm-reason"]').setValue('Duplicate')
    await critical.get('[data-testid="critical-confirm-password"]').setValue('secret')
    await critical.get('[data-testid="critical-confirm-submit"]').trigger('click')
    await flushPromises()

    expect(api.delete).toHaveBeenCalledExactlyOnceWith({
      url: '/admin/events/e2',
      body: { reason: 'Duplicate', password: 'secret' },
    })
    expect(toast.success).toHaveBeenCalledWith('“Fremdes Fest” was deleted.')
    expect(listCalls()).toHaveLength(before + 1)
    expect(w.find('[data-testid="critical-confirm-dialog"]').exists()).toBe(false)
  })

  it('keeps the simple confirmation for a superadmin’s own event', async () => {
    auth.platformOnly = new Set(['e2'])
    dialog.confirmDestructive.mockResolvedValue(true)
    api.delete.mockResolvedValue(undefined)
    const w = mountView()
    await flushPromises()

    await w.get('[data-testid="stub-delete-e1"]').trigger('click')
    await flushPromises()

    expect(dialog.confirmDestructive).toHaveBeenCalledOnce()
    expect(api.delete).toHaveBeenCalledWith({ url: '/events/e1' })
  })
})
