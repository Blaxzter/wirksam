// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { AxiosError, type AxiosResponse } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CriticalConfirmDialog from '@/components/admin/platform/CriticalConfirmDialog.vue'

import i18n from '@/locales/i18n'

/**
 * The password confirmation in front of a critical admin action: the field is
 * there only when the server says the password is not confirmed, the reason
 * needs 3 characters, and the dialog closes only once the action went
 * through.
 */

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({
  useAuthenticatedClient: () => ({ get: api.get }),
}))

const toastApiError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-errors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-errors')>()),
  toastApiError,
}))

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

async function mountDialog(validUntil: string | null, action = vi.fn().mockResolvedValue('ok')) {
  api.get.mockResolvedValue({ data: { valid_until: validUntil } })
  const w = mount(CriticalConfirmDialog, {
    props: {
      open: true,
      confirmLabel: 'Delete event',
      destructive: true,
      action,
    },
    slots: { description: '<strong>“Summer fair”</strong> will be deleted.' },
    global: { plugins: [i18n], stubs },
  })
  await flushPromises()
  return { w, action }
}

const submitButton = (w: Awaited<ReturnType<typeof mountDialog>>['w']) =>
  w.get('[data-testid="critical-confirm-submit"]')

beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
})

describe('CriticalConfirmDialog', () => {
  it('asks the server when it opens and hides the password while the grace holds', async () => {
    const { w } = await mountDialog('2026-12-21T15:10:00')
    expect(api.get).toHaveBeenCalledWith({ url: '/admin/reauth' })
    expect(w.find('[data-testid="critical-confirm-password"]').exists()).toBe(false)
    expect(w.find('[data-testid="critical-confirm-grace"]').text()).toBe(
      'Your password is still confirmed.',
    )
    expect(w.text()).toContain('“Summer fair” will be deleted.')
  })

  it('shows the password field without a grace', async () => {
    const { w } = await mountDialog(null)
    const field = w.get('[data-testid="critical-confirm-password"]')
    expect(field.attributes('type')).toBe('password')
    expect(field.attributes('autocomplete')).toBe('current-password')
  })

  it('keeps confirm disabled under 3 characters of reason', async () => {
    const { w } = await mountDialog('2026-12-21T15:10:00')
    await w.get('[data-testid="critical-confirm-reason"]').setValue('ab')
    expect(submitButton(w).attributes('disabled')).toBeDefined()
    await w.get('[data-testid="critical-confirm-reason"]').setValue('abc')
    expect(submitButton(w).attributes('disabled')).toBeUndefined()
    expect(submitButton(w).text()).toBe('Delete event')
  })

  it('says how long the reason must be, in the text the field points to', async () => {
    const { w } = await mountDialog('2026-12-21T15:10:00')
    const reason = w.get('[data-testid="critical-confirm-reason"]')
    const hintId = reason.attributes('aria-describedby')!.split(' ')[0]!
    expect(w.get(`[id="${hintId}"]`).text()).toContain('At least 3 characters.')
  })

  it('sends reason and password, emits done and closes', async () => {
    const { w, action } = await mountDialog(null)
    await w.get('[data-testid="critical-confirm-reason"]').setValue('Asked by the club')
    await w.get('[data-testid="critical-confirm-password"]').setValue('secret')
    await submitButton(w).trigger('click')
    await flushPromises()

    expect(action).toHaveBeenCalledWith({ reason: 'Asked by the club', password: 'secret' })
    expect(w.emitted('done')).toEqual([['ok']])
    expect(w.emitted('update:open')).toEqual([[false]])
  })

  it('stays open with the message on a wrong password', async () => {
    const refusal = new AxiosError('refused')
    refusal.response = {
      status: 403,
      data: { status: 403, title: 'Forbidden', code: 'admin.password_incorrect' },
    } as AxiosResponse
    const { w } = await mountDialog(null, vi.fn().mockRejectedValue(refusal))
    await w.get('[data-testid="critical-confirm-reason"]').setValue('Asked by the club')
    await w.get('[data-testid="critical-confirm-password"]').setValue('wrong')
    await submitButton(w).trigger('click')
    await flushPromises()

    expect(w.get('[data-testid="critical-confirm-password-error"]').text()).toBe(
      'That password is not correct.',
    )
    expect(w.emitted('update:open')).toBeUndefined()
    expect(toastApiError).not.toHaveBeenCalled()
  })

  it('toasts any other error and stays open', async () => {
    const failure = new Error('boom')
    const { w } = await mountDialog('2026-12-21T15:10:00', vi.fn().mockRejectedValue(failure))
    await w.get('[data-testid="critical-confirm-reason"]').setValue('Asked by the club')
    await submitButton(w).trigger('click')
    await flushPromises()

    expect(toastApiError).toHaveBeenCalledWith(failure)
    expect(w.emitted('error')).toEqual([[failure]])
    expect(w.emitted('update:open')).toBeUndefined()
  })

  it('sends on Enter in the password field', async () => {
    const { w, action } = await mountDialog(null)
    await w.get('[data-testid="critical-confirm-reason"]').setValue('Asked by the club')
    const field = w.get('[data-testid="critical-confirm-password"]')
    await field.setValue('secret')
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(action).toHaveBeenCalledTimes(1)
  })
})
