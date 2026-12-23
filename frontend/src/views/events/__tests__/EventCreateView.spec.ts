// @vitest-environment jsdom
import { flushPromises, shallowMount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import i18n from '@/locales/i18n'
import EventCreateView from '@/views/events/EventCreateView.vue'

/**
 * A new event becomes the one the app shows. Choosing it also reads the profile
 * again, which holds your role per event: until then the profile doesn't know
 * the event you just made, and the event's settings show only one tab.
 */

const calls = vi.hoisted(() => [] as string[])
const api = vi.hoisted(() => ({ post: vi.fn() }))
const store = vi.hoisted(() => ({ loadProfile: vi.fn(), setSelectedEvent: vi.fn() }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => store }))
vi.mock('@/stores/breadcrumb', () => ({
  useBreadcrumbStore: () => ({ setBreadcrumbs: vi.fn() }),
}))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => ({ query: {} }),
  useRouter: () => router,
}))
vi.mock('vue-sonner', () => ({ toast }))
vi.mock('@/composables/useUnsavedChanges', () => ({ useUnsavedChanges: vi.fn() }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

async function submitForm() {
  const w = shallowMount(EventCreateView, { global: { plugins: [i18n] } })
  const vm = w.vm as unknown as {
    name: string
    startDate: { toString(): string; toDate(zone: string): Date }
    endDate: { toString(): string; toDate(zone: string): Date }
    handleSubmit: () => Promise<void>
  }
  const day = { toString: () => '2027-07-01', toDate: () => new Date(2027, 6, 1) }
  vm.name = 'Summer festival'
  vm.startDate = day
  vm.endDate = day
  await vm.handleSubmit()
  await flushPromises()
  return vm
}

beforeEach(() => {
  calls.length = 0
  vi.clearAllMocks()
  api.post.mockResolvedValue({ data: { id: 'e1', name: 'Summer festival' } })
  router.replace.mockImplementation(async () => {
    calls.push('navigate')
  })
})

describe('EventCreateView', () => {
  it('opens the new event in the app before leaving, and says so', async () => {
    store.setSelectedEvent.mockImplementation(async () => {
      calls.push('select')
    })
    await submitForm()
    expect(store.setSelectedEvent).toHaveBeenCalledWith('e1')
    expect(calls).toEqual(['select', 'navigate'])
    expect(toast.success.mock.calls[0]![0]).toContain('Summer festival')
    expect(toast.success.mock.calls[0]![0]).toContain(i18n.global.t('duties.events.nowShown'))
  })

  it('still moves on if choosing it fails, since the event exists', async () => {
    store.setSelectedEvent.mockRejectedValue(new Error('offline'))
    store.loadProfile.mockResolvedValue(undefined)
    await submitForm()
    expect(calls).toEqual(['navigate'])
    expect(store.loadProfile).toHaveBeenCalledOnce()
    expect(toast.success.mock.calls[0]![0]).not.toContain(i18n.global.t('duties.events.nowShown'))
  })

  it('makes one event of a second press while the next page still loads', async () => {
    store.setSelectedEvent.mockResolvedValue(undefined)
    const vm = await submitForm()
    await vm.handleSubmit()
    expect(api.post).toHaveBeenCalledOnce()
  })

  it('says what is missing instead of sending it', async () => {
    const w = shallowMount(EventCreateView, {
      global: { plugins: [i18n] },
    })
    await (w.vm as unknown as { handleSubmit: () => Promise<void> }).handleSubmit()
    await flushPromises()
    expect(api.post).not.toHaveBeenCalled()
    expect((w.vm as unknown as { missing: Record<string, unknown> }).missing).toMatchObject({
      name: true,
    })
  })
})
