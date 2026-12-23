// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import UsersTable from '@/components/admin/users/UsersTable.vue'

import type { UserRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'
import UsersView from '@/views/admin/UsersView.vue'

/** Granting the admin role and suspending somebody ask first; undoing either does not. */

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useRegistrationPolicy', () => ({
  useRegistrationPolicy: () => ({ policy: { value: { mode: 'open' } } }),
}))
const dialog = vi.hoisted(() => ({ confirm: vi.fn(), confirmDestructive: vi.fn() }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => dialog }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

enableAutoUnmount(afterEach)

const user = (over: Partial<UserRead> = {}) =>
  ({
    id: 'u1',
    name: 'Ann',
    email: 'ann@example.com',
    roles: [],
    is_active: true,
    ...over,
  }) as UserRead

async function table() {
  const w = mount(UsersView, {
    global: {
      plugins: [i18n],
      stubs: {
        UsersTable: true,
        UserStatsCards: true,
        ListPagination: true,
        RejectUserDialog: true,
        DeleteUserDialog: true,
      },
    },
  })
  await flushPromises()
  return w.getComponent(UsersTable)
}

beforeEach(() => {
  vi.clearAllMocks()
  i18n.global.locale.value = 'en'
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: true,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  api.get.mockResolvedValue({
    data: { items: [user()], counts: { all: 1, active: 1, pending: 0, rejected: 0, suspended: 0 } },
  })
  api.patch.mockResolvedValue({ data: user() })
})
afterEach(() => vi.unstubAllGlobals())

describe('UsersView', () => {
  it.each([
    ['toggleAdmin', 'confirm', { roles: ['admin'] }],
    ['toggleActive', 'confirmDestructive', { is_active: false }],
  ] as const)('%s asks first, naming the person', async (event, ask, body) => {
    const list = await table()
    dialog[ask].mockResolvedValueOnce(false)
    list.vm.$emit(event, user())
    await flushPromises()
    expect(dialog[ask].mock.calls[0]![0].title).toContain('Ann')
    expect(api.patch).not.toHaveBeenCalled()

    dialog[ask].mockResolvedValueOnce(true)
    list.vm.$emit(event, user())
    await flushPromises()
    expect(api.patch).toHaveBeenCalledWith({ url: '/users/u1', body })
  })

  it('takes the role back and lets somebody in again without a question', async () => {
    const list = await table()
    list.vm.$emit('toggleAdmin', user({ roles: ['admin'] }))
    list.vm.$emit('toggleActive', user({ is_active: false }))
    await flushPromises()
    expect(dialog.confirm).not.toHaveBeenCalled()
    expect(dialog.confirmDestructive).not.toHaveBeenCalled()
    expect(api.patch).toHaveBeenCalledTimes(2)
  })
})
