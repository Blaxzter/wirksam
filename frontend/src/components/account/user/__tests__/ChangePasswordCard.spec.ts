// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import ChangePasswordCard from '@/components/account/user/ChangePasswordCard.vue'

import i18n from '@/locales/i18n'

/** A wrong current password is told at its field, and stays until it is changed. */

const api = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
const toastApiError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-errors', () => ({
  toastApiError,
  normalizeApiError: (error: { code?: string }) => ({ code: error.code }),
}))

const wrong = i18n.global.t('user.settings.password.fields.currentPassword.wrong')

beforeEach(() => {
  api.post.mockReset()
  toastApiError.mockReset()
})

async function submitted() {
  const w = mount(ChangePasswordCard, { attachTo: document.body, global: { plugins: [i18n] } })
  await w.get('[data-testid="input-current-password"]').setValue('not-this-one')
  await w.get('[data-testid="input-new-password"]').setValue('a-new-password')
  await w.get('[data-testid="input-confirm-password"]').setValue('a-new-password')
  await w.get('form').trigger('submit')
  await vi.waitFor(() => expect(api.post).toHaveBeenCalled())
  await flushPromises()
  return w
}

describe('ChangePasswordCard', () => {
  it('says at the field that the current password is wrong', async () => {
    api.post.mockRejectedValueOnce({ code: 'auth.invalid_credentials' })
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    const w = await submitted()
    const current = w.get('[data-testid="input-current-password"]')
    await vi.waitFor(() => expect(w.text()).toContain(wrong))
    expect(document.activeElement).toBe(current.element)
    // Clear of the sticky chip row, which would cover it at the top.
    expect(scrolled.mock.contexts).toEqual([current.element])
    expect(scrolled).toHaveBeenCalledWith({ block: 'center' })
    expect(toastApiError).not.toHaveBeenCalled()

    // Checking another field must not clear it; changing this one does.
    await w.get('[data-testid="input-new-password"]').trigger('blur')
    await flushPromises()
    expect(w.text()).toContain(wrong)
    await current.setValue('another-try')
    await vi.waitFor(() => expect(w.text()).not.toContain(wrong))
    w.unmount()
  })

  it('leaves any other failure to the toast', async () => {
    api.post.mockRejectedValueOnce({ code: 'server.error' })
    const w = await submitted()
    await vi.waitFor(() => expect(toastApiError).toHaveBeenCalled())
    expect(w.text()).not.toContain(wrong)
    w.unmount()
  })
})
