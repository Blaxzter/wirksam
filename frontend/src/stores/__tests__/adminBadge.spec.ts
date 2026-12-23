import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAdminBadgeStore } from '@/stores/adminBadge'

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({
  useAuthenticatedClient: () => ({ get: api.get }),
}))

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
})

describe('adminBadge store', () => {
  it('reads the waiting registrations from /admin/badge', async () => {
    api.get.mockResolvedValue({ data: { pending_registrations: 4 } })
    const store = useAdminBadgeStore()

    await store.refresh()

    expect(api.get).toHaveBeenCalledWith({ url: '/admin/badge' })
    expect(store.pending).toBe(4)
  })

  it('joins a refresh that is already under way', async () => {
    let answer: (value: unknown) => void = () => {}
    api.get.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const store = useAdminBadgeStore()

    const first = store.refresh()
    const second = store.refresh()
    answer({ data: { pending_registrations: 2 } })
    await Promise.all([first, second])

    expect(api.get).toHaveBeenCalledTimes(1)
    expect(store.pending).toBe(2)
  })

  it('keeps the last number when the request fails', async () => {
    api.get.mockResolvedValueOnce({ data: { pending_registrations: 3 } })
    api.get.mockRejectedValueOnce(new Error('offline'))
    const store = useAdminBadgeStore()

    await store.refresh()
    await expect(store.refresh()).resolves.toBeUndefined()

    expect(store.pending).toBe(3)
  })
})
