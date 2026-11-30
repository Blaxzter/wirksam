// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import RequestsForYou from '@/components/dashboard/RequestsForYou.vue'

import type { HelpRequestRead, MyShiftRequest } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * "For you" on the dashboard: help calls first, then shift requests, each
 * answered in place. Saying yes books, so the dashboard is told to re-read.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const call: HelpRequestRead = {
  id: 'h1',
  event_id: 'e1',
  task_id: 't1',
  task_name: 'Bar',
  shift_id: 's1',
  requested_by_id: 'u9',
  requested_by_name: 'Mira',
  needed: 2,
  message: 'Lange Schlange',
  include_unregistered: false,
  state: 'open',
  date: '2026-06-11',
  start_time: '14:05:00',
  end_time: '15:05:00',
  location: 'Festwiese',
  created_at: '2026-06-11T12:05:00',
  recipient_count: 4,
  accepted_count: 0,
  declined_count: 0,
  confirmed_count: 0,
  helper_names: [],
  my_response: null,
  is_recipient: true,
  can_cancel: false,
}

const request: MyShiftRequest = {
  id: 'r1',
  message: null,
  created_at: '2026-06-01T10:00:00',
  requested_by_name: 'Jonas',
  shift: {
    shift_id: 's2',
    title: 'Kasse',
    date: '2026-06-12',
    start_time: '10:00:00',
    end_time: '12:00:00',
    location: null,
    task_id: 't2',
    task_name: 'Kasse',
    event_id: 'e1',
    event_name: 'Sommerfest',
    event_timezone: 'Europe/Berlin',
    open_places: 1,
    vouchers_per_shift: 0,
  },
}

function respond(calls: HelpRequestRead[], requests: MyShiftRequest[]) {
  api.get.mockImplementation(({ url }: { url: string }) =>
    Promise.resolve({ data: url === '/help-requests/me' ? calls : requests }),
  )
}

async function mountCard() {
  const wrapper = mount(RequestsForYou, { global: { plugins: [i18n] } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'en'
  api.get.mockReset()
  api.post.mockReset()
  api.post.mockResolvedValue({ data: {} })
})

describe('RequestsForYou', () => {
  it('draws nothing when nothing waits for an answer', async () => {
    respond([], [])
    const wrapper = await mountCard()
    expect(wrapper.find('[data-testid="dashboard-for-you"]').exists()).toBe(false)
  })

  it('shows a help call with who asks, how many and until when', async () => {
    respond([call], [])
    const wrapper = await mountCard()
    const card = wrapper.get('[data-testid="for-you-help-call"]')
    expect(card.text()).toContain('Help needed at Bar')
    expect(card.text()).toContain('Mira needs 2 more people until 15:05')
    expect(card.text()).toContain('Lange Schlange')
  })

  it('saying yes to a help call books and tells the dashboard', async () => {
    respond([call], [])
    const wrapper = await mountCard()
    await wrapper.get('[data-testid="btn-help-accept"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith({ url: '/help-requests/h1/accept' })
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })

  it('an accepted call says you are on your way instead of asking again', async () => {
    respond([{ ...call, my_response: 'accepted' }], [])
    const wrapper = await mountCard()
    expect(wrapper.find('[data-testid="for-you-help-coming"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="btn-help-accept"]').exists()).toBe(false)
  })

  it('declining a shift request does not re-read the dashboard', async () => {
    respond([], [request])
    const wrapper = await mountCard()
    expect(wrapper.get('[data-testid="for-you-shift-request"]').text()).toContain(
      'Jonas asks whether you can take this shift.',
    )
    await wrapper.get('[data-testid="btn-request-decline"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith({ url: '/shift-requests/r1/decline' })
    expect(wrapper.emitted('changed')).toBeUndefined()
  })

  it('a full shift cannot be taken any more', async () => {
    respond([], [{ ...request, shift: { ...request.shift, open_places: 0 } }])
    const wrapper = await mountCard()
    expect(
      wrapper.get('[data-testid="btn-request-accept"]').attributes('disabled'),
    ).toBeDefined()
  })
})
