import { ref } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth'

import type { UserProfile } from '@/client/types.gen'

/**
 * The per-event role questions the screens ask. The platform superadmin
 * passes every owner check, but the owner's delete and hand-over refuse one
 * who does not own the event themselves; `ownsOnlyAsSuperadmin` is how the
 * screens tell the two apart.
 */

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))
vi.mock('@/composables/useAuth', () => ({
  useAuth: () => ({ isAuthenticated: ref(true), user: ref(null), logout: vi.fn() }),
}))
vi.mock('@/composables/useAuthenticatedClient', () => ({
  useAuthenticatedClient: () => ({ get: vi.fn(), put: vi.fn() }),
}))
vi.mock('@/composables/usePalette', () => ({ usePalette: () => ({ setPalette: vi.fn() }) }))

function signedIn(profile: Partial<UserProfile>) {
  const store = useAuthStore()
  store.profile = profile as UserProfile
  return store
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('auth store – event roles', () => {
  it('a superadmin owns every event, but only some of them themselves', () => {
    const store = signedIn({ is_admin: true, event_roles: { own: 'owner', helps: 'admin' } })

    expect(['own', 'helps', 'other'].map((id) => store.isEventOwner(id))).toEqual([
      true,
      true,
      true,
    ])
    expect(store.ownsOnlyAsSuperadmin('own')).toBe(false)
    expect(store.ownsOnlyAsSuperadmin('helps')).toBe(true)
    expect(store.ownsOnlyAsSuperadmin('other')).toBe(true)
    expect(store.ownsOnlyAsSuperadmin(null)).toBe(false)
  })

  it('is never true for an account without the platform role', () => {
    const store = signedIn({ is_admin: false, event_roles: { own: 'owner', helps: 'admin' } })

    expect(store.isEventOwner('own')).toBe(true)
    expect(store.isEventOwner('helps')).toBe(false)
    expect(['own', 'helps', 'other'].map((id) => store.ownsOnlyAsSuperadmin(id))).toEqual([
      false,
      false,
      false,
    ])
  })
})
