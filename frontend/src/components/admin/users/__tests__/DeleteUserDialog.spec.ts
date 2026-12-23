// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { AxiosError, type AxiosResponse } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import DeleteUserDialog from '@/components/admin/users/DeleteUserDialog.vue'

import type { UserOwnedContent, UserRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * Deleting an account is a critical action: the dialog sends
 * `DELETE /admin/users/{id}` itself, with who takes over what the account
 * owns (`transfer_to_user_id`), the reason and the password in the body.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { id: 'admin1' } }) }))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast }))

function user(over: Partial<UserRead> = {}): UserRead {
  return {
    id: 'u1',
    subject: 'local|u1',
    email: 'dora@example.org',
    name: 'Dora Delete',
    roles: [],
    is_active: true,
    approval_status: 'approved',
    rejection_reason: null,
    created_at: '2026-11-01T10:00:00',
    updated_at: '2026-11-01T10:00:00',
    ...over,
  } as UserRead
}

function problem(status: number, code: string): AxiosError {
  return new AxiosError('refused', String(status), undefined, undefined, {
    status,
    data: { status, code, title: 'refused' },
  } as AxiosResponse)
}

let owned: UserOwnedContent = { events: 0, tasks: 0, total: 0 }

type GetArgs = { url: string; query?: Record<string, unknown> }

const passthrough = { template: '<div><slot /></div>' }
const stubs = {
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

async function mountOpen() {
  const w = mount(DeleteUserDialog, {
    attachTo: document.body,
    props: { open: false, user: user() },
    global: { plugins: [i18n], stubs },
  })
  await w.setProps({ open: true })
  await flushPromises()
  return w
}

async function fillAndConfirm(w: Awaited<ReturnType<typeof mountOpen>>) {
  await w.get('[data-testid="critical-confirm-reason"]').setValue('Doppeltes Konto')
  await w.get('[data-testid="critical-confirm-password"]').setValue('secret')
  await w.get('[data-testid="critical-confirm-submit"]').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
  owned = { events: 0, tasks: 0, total: 0 }
  api.get.mockImplementation(({ url }: GetArgs) => {
    if (url === '/admin/reauth') return Promise.resolve({ data: { valid_until: null } })
    if (url.endsWith('/owned-content')) return Promise.resolve({ data: owned })
    return Promise.resolve({
      data: { items: [user({ id: 'u3', name: 'Erik Erbe', email: 'erik@example.org' })] },
    })
  })
  api.delete.mockResolvedValue({ data: undefined })
})

describe('DeleteUserDialog', () => {
  it('waits for a reason and the password', async () => {
    const w = await mountOpen()
    const submit = w.get('[data-testid="critical-confirm-submit"]')
    expect(submit.attributes('disabled')).toBeDefined()

    await w.get('[data-testid="critical-confirm-reason"]').setValue('Doppeltes Konto')
    expect(submit.attributes('disabled')).toBeDefined()
    await w.get('[data-testid="critical-confirm-password"]').setValue('secret')
    expect(submit.attributes('disabled')).toBeUndefined()
  })

  it('deletes an account that owns nothing, with the reason and password', async () => {
    const w = await mountOpen()
    await fillAndConfirm(w)

    expect(api.delete).toHaveBeenCalledWith({
      url: '/admin/users/u1',
      body: { reason: 'Doppeltes Konto', password: 'secret', transfer_to_user_id: null },
    })
    expect(w.emitted('done')).toHaveLength(1)
    expect(w.emitted('update:open')).toEqual([[false]])
  })

  it('hands what the account owns to me by default', async () => {
    owned = { events: 2, tasks: 1, total: 3 }
    const w = await mountOpen()
    expect(w.get('[data-testid="owned-events-count"]').text()).toContain('2')
    await fillAndConfirm(w)

    expect(api.delete.mock.calls[0]?.[0]).toMatchObject({
      body: { transfer_to_user_id: 'admin1', reason: 'Doppeltes Konto', password: 'secret' },
    })
  })

  it('hands it to someone else once they are picked', async () => {
    owned = { events: 1, tasks: 0, total: 1 }
    const w = await mountOpen()
    await w.get('#transfer-other').trigger('click')
    await flushPromises()
    await w.get('[data-testid="critical-confirm-reason"]').setValue('Doppeltes Konto')
    await w.get('[data-testid="critical-confirm-password"]').setValue('secret')
    const submit = w.get('[data-testid="critical-confirm-submit"]')
    // Nobody picked yet.
    expect(submit.attributes('disabled')).toBeDefined()

    const candidate = w.findAll('button[aria-pressed]').find((b) => b.text().includes('Erik'))
    await candidate!.trigger('click')
    await submit.trigger('click')
    await flushPromises()

    expect(api.delete.mock.calls[0]?.[0]).toMatchObject({
      url: '/admin/users/u1',
      body: { transfer_to_user_id: 'u3' },
    })
  })

  it('stays open and shows the error when the password is wrong', async () => {
    api.delete.mockRejectedValue(problem(403, 'admin.password_incorrect'))
    const w = await mountOpen()
    await fillAndConfirm(w)

    expect(w.find('[data-testid="critical-confirm-password-error"]').exists()).toBe(true)
    expect(w.emitted('done')).toBeUndefined()
  })

  it('toasts another refusal and loads what the account owns again', async () => {
    api.delete.mockRejectedValue(problem(409, 'user.owns_content'))
    const w = await mountOpen()
    const loads = () =>
      api.get.mock.calls.filter(([a]) => (a as GetArgs).url.endsWith('/owned-content')).length
    const before = loads()
    await fillAndConfirm(w)

    expect(toast.error).toHaveBeenCalled()
    expect(loads()).toBe(before + 1)
    expect(w.emitted('done')).toBeUndefined()
  })

  it('offers to load what the account owns again when that failed', async () => {
    let fail = true
    api.get.mockImplementation(({ url }: GetArgs) => {
      if (url === '/admin/reauth') return Promise.resolve({ data: { valid_until: null } })
      if (url.endsWith('/owned-content'))
        return fail
          ? Promise.reject(problem(503, 'server.unavailable'))
          : Promise.resolve({ data: owned })
      return Promise.resolve({ data: { items: [] } })
    })
    const w = await mountOpen()
    expect(w.get('[data-testid="owned-content-error"]').text()).toContain('could not be loaded')
    await w.get('[data-testid="critical-confirm-reason"]').setValue('Doppeltes Konto')
    await w.get('[data-testid="critical-confirm-password"]').setValue('secret')
    expect(w.get('[data-testid="critical-confirm-submit"]').attributes('disabled')).toBeDefined()

    fail = false
    await w.get('[data-testid="owned-content-retry"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="owned-content-error"]').exists()).toBe(false)
    expect(w.get('[data-testid="critical-confirm-submit"]').attributes('disabled')).toBeUndefined()
  })
})
