// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import { AxiosError, type AxiosResponse } from 'axios'
import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { UserListResponse, UserRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'
import UsersView from '@/views/admin/UsersView.vue'

/**
 * User management: deactivating, activating and the platform admin role go
 * through the password confirmation to their `/admin/users` routes with the
 * reason (and the optional message to a deactivated person); the reason of a
 * suspension is still a plain `PATCH /users/{id}`, with nothing else in it.
 */

const api = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

vi.mock('@/composables/useRegistrationPolicy', () => ({
  useRegistrationPolicy: () => ({ policy: ref(null), load: vi.fn() }),
}))

const route = vi.hoisted(() => ({ name: 'admin-users', query: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ replace: vi.fn() }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => route,
  useRouter: () => router,
}))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast }))

vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useMediaQuery: () => ref(true),
}))

function user(over: Partial<UserRead> = {}): UserRead {
  return {
    id: 'u1',
    subject: 'local|u1',
    email: 'maria@example.org',
    name: 'Maria Weber',
    roles: [],
    is_active: true,
    approval_status: 'approved',
    rejection_reason: null,
    created_at: '2026-11-01T10:00:00',
    updated_at: '2026-11-01T10:00:00',
    ...over,
  } as UserRead
}

let rows: UserRead[] = []

function problem(status: number, code: string): AxiosError {
  return new AxiosError('refused', String(status), undefined, undefined, {
    status,
    data: { status, code, title: 'refused' },
  } as AxiosResponse)
}

function listOf(items: UserRead[]): { data: UserListResponse } {
  return {
    data: {
      items,
      skip: 0,
      limit: 20,
      counts: { all: items.length, active: items.length, pending: 0, rejected: 0, suspended: 0 },
    },
  }
}

/** The table, reduced to one button per row action, on the first row. */
const TableStub = defineComponent({
  props: { users: { type: Array, required: true }, updatingId: { type: String, default: null } },
  emits: ['approve', 'reject', 'toggleActive', 'suspendReason', 'toggleAdmin', 'delete'],
  setup(props, { emit }) {
    const first = () => props.users[0]
    return () =>
      h('div', { 'data-testid': 'users-table' }, [
        h('button', { 'data-testid': 'stub-active', onClick: () => emit('toggleActive', first()) }),
        h('button', { 'data-testid': 'stub-admin', onClick: () => emit('toggleAdmin', first()) }),
        h('button', {
          'data-testid': 'stub-reason',
          onClick: () => emit('suspendReason', first()),
        }),
        h('button', { 'data-testid': 'stub-delete', onClick: () => emit('delete', first()) }),
      ])
  },
})

const DeleteStub = defineComponent({
  props: { open: Boolean, user: { type: Object, default: null } },
  emits: ['update:open', 'done'],
  setup(props, { emit }) {
    return () =>
      props.open
        ? h('button', { 'data-testid': 'stub-delete-done', onClick: () => emit('done') })
        : null
  },
})

const passthrough = { template: '<div><slot /></div>' }
const stubs = {
  UsersTable: TableStub,
  UsersGroupedList: true,
  UserStatsCards: true,
  StickyPageBar: passthrough,
  ListPagination: true,
  DeleteUserDialog: DeleteStub,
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
  return mount(UsersView, {
    attachTo: document.body,
    global: { plugins: [i18n, createPinia()], stubs },
  })
}

type GetArgs = { url: string; query?: Record<string, unknown> }
const listCalls = () =>
  api.get.mock.calls.map(([args]) => args as GetArgs).filter((args) => args.url === '/users/')

async function confirmWith(
  w: ReturnType<typeof mountView>,
  { reason = 'Spam gemeldet', password = 'secret' } = {},
) {
  const dialog = w.get('[data-testid="critical-confirm-dialog"]')
  await dialog.get('[data-testid="critical-confirm-reason"]').setValue(reason)
  await dialog.get('[data-testid="critical-confirm-password"]').setValue(password)
  await dialog.get('[data-testid="critical-confirm-submit"]').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
  route.query = {}
  rows = [user()]
  api.get.mockImplementation(({ url }: GetArgs) =>
    Promise.resolve(url === '/admin/reauth' ? { data: { valid_until: null } } : listOf(rows)),
  )
})

describe('UsersView', () => {
  it('opens on the queue with ?status=pending', async () => {
    route.query = { status: 'pending' }
    mountView()
    await flushPromises()
    expect(listCalls()[0]?.query).toMatchObject({ status_filter: 'pending' })
  })

  it('keeps the chosen status in the address', async () => {
    route.query = { status: 'pending', q: 'kept' }
    const w = mountView()
    await flushPromises()

    await w.get('[data-testid="users-status-active"]').trigger('click')
    await flushPromises()
    expect(router.replace).toHaveBeenLastCalledWith({ query: { status: 'active', q: 'kept' } })
    expect(listCalls().at(-1)?.query).toMatchObject({ status_filter: 'active' })

    await w.get('[data-testid="users-status-all"]').trigger('click')
    await flushPromises()
    expect(router.replace).toHaveBeenLastCalledWith({ query: { q: 'kept' } })
  })

  it('deactivates through the confirmation, with the message to the person', async () => {
    api.post.mockResolvedValue({ data: user({ is_active: false }) })
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-active"]').trigger('click')
    await flushPromises()

    const dialog = w.get('[data-testid="critical-confirm-dialog"]')
    expect(dialog.text()).toContain('Deactivate account')
    expect(dialog.get('strong').text()).toBe('Maria Weber')
    await dialog.get('[data-testid="suspend-message"]').setValue('  Bitte melde dich.  ')
    const before = listCalls().length
    await confirmWith(w)

    expect(api.post).toHaveBeenCalledWith({
      url: '/admin/users/u1/suspend',
      body: { reason: 'Spam gemeldet', password: 'secret', message: 'Bitte melde dich.' },
    })
    expect(api.patch).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith('Deactivated account for Maria Weber.')
    expect(listCalls()).toHaveLength(before + 1)
    expect(w.find('[data-testid="critical-confirm-dialog"]').exists()).toBe(false)
  })

  it('sends no message when none is written', async () => {
    api.post.mockResolvedValue({ data: user({ is_active: false }) })
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-active"]').trigger('click')
    await flushPromises()
    await confirmWith(w)

    expect(api.post.mock.calls[0]?.[0]).toMatchObject({ body: { message: null } })
  })

  it('activates a deactivated account through the confirmation', async () => {
    rows = [user({ is_active: false })]
    api.post.mockResolvedValue({ data: user() })
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-active"]').trigger('click')
    await flushPromises()

    expect(w.find('[data-testid="suspend-message"]').exists()).toBe(false)
    await confirmWith(w, { reason: 'Geklärt' })

    expect(api.post).toHaveBeenCalledWith({
      url: '/admin/users/u1/reinstate',
      body: { reason: 'Geklärt', password: 'secret' },
    })
    expect(toast.success).toHaveBeenCalledWith('Activated account for Maria Weber.')
  })

  it.each([
    { roles: [] as string[], isAdmin: true, toastText: 'Granted admin role to Maria Weber.' },
    { roles: ['admin'], isAdmin: false, toastText: 'Removed admin role from Maria Weber.' },
  ])('sets the admin role to $isAdmin', async ({ roles, isAdmin, toastText }) => {
    rows = [user({ roles })]
    api.put.mockResolvedValue({ data: user({ roles: isAdmin ? ['admin'] : [] }) })
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-admin"]').trigger('click')
    await flushPromises()
    await confirmWith(w, { reason: 'Neue Vertretung' })

    expect(api.put).toHaveBeenCalledWith({
      url: '/admin/users/u1/platform-admin',
      body: { reason: 'Neue Vertretung', password: 'secret', is_admin: isAdmin },
    })
    expect(toast.success).toHaveBeenCalledWith(toastText)
  })

  it('keeps the dialog open with the message when the password is wrong', async () => {
    api.post.mockRejectedValue(problem(403, 'admin.password_incorrect'))
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-active"]').trigger('click')
    await flushPromises()
    await confirmWith(w)

    const dialog = w.get('[data-testid="critical-confirm-dialog"]')
    expect(dialog.find('[data-testid="critical-confirm-password-error"]').exists()).toBe(true)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('records the reason of a suspension with a plain PATCH and nothing else', async () => {
    rows = [user({ is_active: false })]
    api.patch.mockResolvedValue({ data: user({ is_active: false, rejection_reason: 'Spam' }) })
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-reason"]').trigger('click')
    await flushPromises()

    const dialog = w.get('[role="dialog"]')
    await dialog.get('textarea').setValue('Spam')
    const save = dialog.findAll('button').find((b) => b.text() === 'Save')
    await save!.trigger('click')
    await flushPromises()

    expect(api.patch).toHaveBeenCalledWith({
      url: '/users/u1',
      body: { rejection_reason: 'Spam' },
    })
  })

  it('reloads and toasts once the delete dialog is done', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-delete"]').trigger('click')
    await flushPromises()
    const before = listCalls().length
    await w.get('[data-testid="stub-delete-done"]').trigger('click')
    await flushPromises()

    expect(toast.success).toHaveBeenCalledWith('Deleted account for Maria Weber.')
    expect(listCalls()).toHaveLength(before + 1)
  })

  it('counts the waiting registrations again after deleting one', async () => {
    rows = [user({ approval_status: 'pending' })]
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-delete"]').trigger('click')
    await flushPromises()
    const badgeCalls = () =>
      api.get.mock.calls.filter(([a]) => (a as GetArgs).url === '/admin/badge')
    const before = badgeCalls().length
    await w.get('[data-testid="stub-delete-done"]').trigger('click')
    await flushPromises()

    expect(badgeCalls()).toHaveLength(before + 1)
  })

  it('leaves the badge alone after deleting an approved account', async () => {
    const w = mountView()
    await flushPromises()
    await w.get('[data-testid="stub-delete"]').trigger('click')
    await flushPromises()
    await w.get('[data-testid="stub-delete-done"]').trigger('click')
    await flushPromises()

    expect(api.get.mock.calls.some(([a]) => (a as GetArgs).url === '/admin/badge')).toBe(false)
  })
})
