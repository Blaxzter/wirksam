// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { h } from 'vue'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { invalidateLocations } from '@/composables/useLocations'

import EventLocations from '@/components/locations/EventLocations.vue'

import i18n from '@/locales/i18n'

/** Deleting a place takes its row away, and the keyboard user's focus must not go with it. */

const api = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }))
const dialog = vi.hoisted(() => ({ confirmDestructive: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => dialog }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

const place = (id: string, name: string) => ({ id, event_id: 'e1', name })

async function mountList() {
  // The page around it has the heading.
  const page = {
    render: () => h('div', [h('h1', 'Locations'), h(EventLocations, { eventId: 'e1' })]),
  }
  const w = mount(page, {
    attachTo: document.body,
    global: { plugins: [i18n], stubs: { LocationFormDialog: true } },
  })
  await flushPromises()
  const bin = w.get<HTMLButtonElement>('[data-testid="btn-delete-location-l1"]')
  bin.element.focus()
  return { w, bin }
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  invalidateLocations()
  dialog.confirmDestructive.mockResolvedValue(true)
  api.get.mockResolvedValue({ data: [place('l1', 'Foyer'), place('l2', 'Kitchen')] })
})

describe('EventLocations', () => {
  it('moves focus to the heading of the page when a place is deleted', async () => {
    const { w, bin } = await mountList()
    api.delete.mockResolvedValue(undefined)
    api.get.mockResolvedValue({ data: [place('l2', 'Kitchen')] })
    await bin.trigger('click')
    await flushPromises()
    expect(api.delete).toHaveBeenCalledWith({ url: '/locations/l1' })
    expect(w.find('[data-testid="location-row-l1"]').exists()).toBe(false)
    expect(document.activeElement).toBe(w.get('h1').element)
  })

  it('keeps focus on the button when the server refuses', async () => {
    const { bin } = await mountList()
    api.delete.mockRejectedValue(new Error('offline'))
    await bin.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(bin.element)
  })
})
