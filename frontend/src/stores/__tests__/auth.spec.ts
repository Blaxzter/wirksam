// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth'

import i18n from '@/locales/i18n'

/**
 * The shell depends on the profile only showing up together with the selected
 * event: the router guard reads both.
 */

const holders = vi.hoisted(() => ({
  session: null as unknown as Record<string, unknown>,
  get: vi.fn(),
  put: vi.fn(),
}))

vi.mock('@/composables/useAuth', () => ({ useAuth: () => holders.session }))
vi.mock('@/composables/useAuthenticatedClient', () => ({
  useAuthenticatedClient: () => ({ get: holders.get, put: holders.put }),
}))
vi.mock('@/composables/usePalette', () => ({ usePalette: () => ({ value: 'light' }) }))

const isAuthenticated = ref(true)

function useStore() {
  let store!: ReturnType<typeof useAuthStore>
  mount(
    {
      setup() {
        store = useAuthStore()
        return () => null
      },
    },
    { global: { plugins: [createPinia(), i18n] } },
  )
  return store
}

beforeEach(() => {
  vi.clearAllMocks()
  isAuthenticated.value = true
  holders.session = { isAuthenticated, user: ref(null), logout: vi.fn() }
})

describe('loading the profile', () => {
  it('waits for the selected event, so nobody sees one without the other', async () => {
    let answer!: (value: unknown) => void
    holders.get.mockImplementation(({ url }: { url: string }) =>
      url === '/users/me'
        ? Promise.resolve({ data: { id: 'u1', selected_event_id: 'e1' } })
        : new Promise((resolve) => (answer = resolve)),
    )
    const store = useStore()
    const loading = store.ensureProfile()
    await flushPromises()
    expect(store.profile).toBeNull()
    expect(store.profileLoading).toBe(true)

    answer({ data: { id: 'e1', is_expired: true } })
    await loading
    expect(store.profile?.id).toBe('u1')
    expect(store.selectedEvent?.is_expired).toBe(true)
  })

  it('still loads the profile when the event cannot be read', async () => {
    holders.get.mockImplementation(({ url }: { url: string }) =>
      url === '/users/me'
        ? Promise.resolve({ data: { id: 'u1', selected_event_id: 'gone' } })
        : Promise.reject(new Error('404')),
    )
    const store = useStore()
    await store.ensureProfile()
    expect(store.profile?.id).toBe('u1')
    expect(store.selectedEvent).toBeNull()
  })

  it('puts nothing back for someone who signed out meanwhile', async () => {
    holders.get.mockImplementation(({ url }: { url: string }) => {
      if (url === '/users/me')
        return Promise.resolve({ data: { id: 'u1', selected_event_id: 'e1' } })
      isAuthenticated.value = false
      return Promise.resolve({ data: { id: 'e1' } })
    })
    const store = useStore()
    expect(await store.ensureProfile()).toBeNull()
    expect(store.profile).toBeNull()
    expect(store.selectedEvent).toBeNull()
  })
})
