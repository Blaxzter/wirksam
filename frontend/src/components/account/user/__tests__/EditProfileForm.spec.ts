// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import EditProfileForm from '@/components/account/user/EditProfileForm.vue'

import type { AuthUser } from '@/lib/auth-session'
import i18n from '@/locales/i18n'

const api = vi.hoisted(() => ({ patch: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

const account = {
  id: 'u1',
  name: 'Mira Vogel',
  phone_number: '0151 2345678',
} as unknown as AuthUser

async function saved(user: AuthUser, change: Record<string, string>) {
  const w = mount(EditProfileForm, {
    props: { user },
    global: { plugins: [i18n], stubs: { AvatarPicker: true, ProfileEmail: true } },
  })
  for (const [name, value] of Object.entries(change)) {
    await w.get(`[name="${name}"]`).setValue(value)
  }
  await w.get('form').trigger('submit')
  await vi.waitFor(() => expect(api.patch).toHaveBeenCalled())
  await flushPromises()
  w.unmount()
  return api.patch.mock.calls[0]![0].body
}

beforeEach(() => api.patch.mockReset().mockResolvedValue({}))

describe('EditProfileForm', () => {
  it('can take a saved phone number away', async () => {
    expect(await saved(account, { phone_number: '' })).toMatchObject({ phone_number: '' })
  })

  it('sends no phone number for somebody who never gave one', async () => {
    const body = await saved({ ...account, phone_number: null } as AuthUser, { name: 'Mira V.' })
    expect(body).toMatchObject({ name: 'Mira V.' })
    expect(body.phone_number).toBeUndefined()
  })
})
