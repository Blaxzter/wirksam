// @vitest-environment jsdom
import { RouterLinkStub, flushPromises, mount } from '@vue/test-utils'

import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BookingRead, ShiftRead, TaskRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'
import BookingDetailView from '@/views/bookings/BookingDetailView.vue'

/**
 * One booking: named after its task, with whom to ask, and only the reminders
 * that can still be set. A moment that has passed would expire at once, and the
 * server refuses any on a cancelled booking.
 */
const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), delete: vi.fn() }))

vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ profile: { id: 'u1', time_format: 'h24' }, user: null }),
}))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => ({ params: { bookingId: 'b1' }, query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const SHIFT = {
  id: 's1',
  task_id: 't1',
  title: 'Café counter 13:00-14:30',
  date: '2026-12-22',
  start_time: '13:00:00',
  end_time: '14:30:00',
  max_bookings: 2,
  event_timezone: 'Europe/Berlin',
} as ShiftRead
const TASK = {
  id: 't1',
  name: 'Café counter',
  managers: [{ user_id: 'u9', name: 'Mira Lindqvist' }],
} as unknown as TaskRead

let status: BookingRead['status']

function routeApi() {
  api.get.mockImplementation(({ url }: { url: string }) => {
    if (url === '/bookings/b1')
      return Promise.resolve({ data: { id: 'b1', shift_id: 's1', status, notes: 'Late' } })
    if (url === '/shifts/s1') return Promise.resolve({ data: SHIFT })
    if (url === '/tasks/t1') return Promise.resolve({ data: TASK })
    if (url === '/shifts/s1/bookings') return Promise.resolve({ data: [] })
    if (url === '/bookings/b1/reminders') return Promise.resolve({ data: { items: [] } })
    return Promise.resolve({ data: [] })
  })
}

async function mountView() {
  const w = mount(BookingDetailView, {
    attachTo: document.body,
    global: {
      plugins: [createPinia(), i18n],
      stubs: {
        RouterLink: RouterLinkStub,
        DropdownMenu: { template: '<div><slot /></div>' },
        DropdownMenuTrigger: { template: '<div><slot /></div>' },
        DropdownMenuContent: { template: '<div><slot /></div>' },
        DropdownMenuItem: { template: '<div><slot /></div>' },
        ShiftRoster: true,
        VenueMiniMap: true,
      },
    },
  })
  await flushPromises()
  return w
}

const offsets = (w: Awaited<ReturnType<typeof mountView>>) =>
  w
    .findAll('[data-testid^="reminder-offset-"]')
    .map((item) => Number(item.attributes('data-testid')!.replace('reminder-offset-', '')))

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.clearAllMocks()
  status = 'confirmed'
  routeApi()
  // 10:30 in Berlin: two and a half hours before the shift.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T09:30:00Z') })
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('BookingDetailView', () => {
  it('is named after the task and says who is in charge', async () => {
    const w = await mountView()
    expect(w.find('[data-testid="page-heading"]').text()).toBe('Café counter')
    expect(w.text()).toContain('13:00 – 14:30')
    expect(w.text()).toContain('Mira Lindqvist')
  })

  it('offers only the reminders that can still come', async () => {
    const w = await mountView()
    expect(offsets(w)).toEqual([15, 30, 60, 120])
  })

  it('offers no reminders on a cancelled booking', async () => {
    status = 'cancelled'
    const w = await mountView()
    expect(w.find('[data-testid="booking-status"]').text()).toBe('Cancelled')
    expect(w.find('[data-testid="btn-add-reminder"]').exists()).toBe(false)
    expect(w.find('[data-testid="btn-cancel-booking"]').exists()).toBe(false)
  })

  it('says that the shift is over, not the task', async () => {
    vi.setSystemTime(new Date('2026-12-22T18:00:00Z'))
    const w = await mountView()
    expect(w.text()).toContain('This shift is over.')
    expect(offsets(w)).toEqual([])
  })

  it('moves focus into the note, and back to the button after', async () => {
    const w = await mountView()
    await w.find('[data-testid="btn-edit-notes"]').trigger('click')
    await flushPromises()
    expect(document.activeElement?.tagName).toBe('TEXTAREA')

    const cancel = w
      .findAll('[data-testid="section-notes"] button')
      .find((button) => button.text() === 'Cancel')!
    await cancel.trigger('click')
    await flushPromises()
    expect(document.activeElement?.getAttribute('data-testid')).toBe('btn-edit-notes')
  })
})
