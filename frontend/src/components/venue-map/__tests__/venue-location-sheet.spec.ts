// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import VenueLocationSheet from '@/components/venue-map/VenueLocationSheet.vue'

import type { LocationRead, LocationShiftRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * The location sheet's shift list: it must never show one place's (or day's)
 * shifts, with live Book buttons, under another place's title, nor offer Book
 * on a shift the server would refuse (over, or a voucher shift under way).
 */

const get = vi.fn()
vi.mock('@/composables/useAuthenticatedClient', () => ({
  useAuthenticatedClient: () => ({ get, post: vi.fn() }),
}))

const passthrough = { template: '<div><slot /></div>' }
const stubs = {
  ResponsiveDialog: passthrough,
  ResponsiveDialogBody: passthrough,
  ResponsiveDialogContent: passthrough,
  ResponsiveDialogDescription: passthrough,
  ResponsiveDialogHeader: passthrough,
  ResponsiveDialogTitle: passthrough,
  ShiftDetailDialog: true,
  LocationDescription: true,
}

const place = (id: string): LocationRead => ({
  id,
  event_id: 'e1',
  name: id,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
})

const shift = (id: string): LocationShiftRead =>
  ({
    id,
    task_id: 't1',
    task_name: 'Bar',
    title: 'Bar',
    date: '2026-10-12',
    start_time: '10:00:00',
    end_time: '12:00:00',
    max_bookings: 2,
    current_bookings: 0,
    is_booked_by_me: false,
  }) as LocationShiftRead

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'en'
  get.mockReset()
  // The morning of the shifts' day: nothing has started yet. Only the clock
  // is faked, so promises and timers still run.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 12, 8, 0))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('VenueLocationSheet', () => {
  it('clears the list when the location or day changes, keeps it on a reload', async () => {
    get.mockResolvedValueOnce({ data: [shift('s-a')] })
    const wrapper = mount(VenueLocationSheet, {
      props: { location: place('a'), day: '2026-10-12', open: true },
      global: { plugins: [i18n], stubs },
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="sheet-book-s-a"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="sheet-book-s-a"]').attributes('aria-label')).toMatch(
      /^Book 10:00/,
    )

    // Another place: A's rows go at once, before B's answer arrives.
    let resolveB!: (v: unknown) => void
    get.mockReturnValueOnce(new Promise((r) => (resolveB = r)))
    await wrapper.setProps({ location: place('b') })
    expect(wrapper.find('[data-testid="sheet-book-s-a"]').exists()).toBe(false)
    resolveB({ data: [shift('s-b')] })
    await flushPromises()
    expect(wrapper.find('[data-testid="sheet-book-s-b"]').exists()).toBe(true)

    // Another day, same place: cleared as well.
    get.mockReturnValueOnce(new Promise(() => {}))
    await wrapper.setProps({ day: '2026-10-13' })
    expect(wrapper.find('[data-testid="sheet-book-s-b"]').exists()).toBe(false)
  })

  it('keeps the rows while the same location and day reload', async () => {
    get.mockResolvedValueOnce({ data: [shift('s-a')] })
    const wrapper = mount(VenueLocationSheet, {
      props: { location: place('a'), day: '2026-10-12', open: true },
      global: { plugins: [i18n], stubs },
    })
    await flushPromises()
    get.mockReturnValueOnce(new Promise(() => {}))
    // Closing and reopening the same place reloads the same pair.
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect(wrapper.find('[data-testid="sheet-book-s-a"]').exists()).toBe(true)
  })

  it('offers no Book on a shift that is over', async () => {
    vi.setSystemTime(new Date(2026, 9, 12, 12, 30))
    get.mockResolvedValueOnce({ data: [shift('s-a')] })
    const wrapper = mount(VenueLocationSheet, {
      props: { location: place('a'), day: '2026-10-12', open: true },
      global: { plugins: [i18n], stubs },
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="sheet-book-s-a"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="sheet-over-s-a"]').text()).toBe('Over')
  })

  it('offers no Book on a voucher shift under way, unless the viewer runs the task', async () => {
    vi.setSystemTime(new Date(2026, 9, 12, 11, 0))
    get.mockResolvedValueOnce({
      data: [
        { ...shift('s-voucher'), vouchers_per_shift: 2, can_manage: false },
        { ...shift('s-mine'), vouchers_per_shift: 2, can_manage: true },
        { ...shift('s-plain'), vouchers_per_shift: 0, can_manage: false },
      ],
    })
    const wrapper = mount(VenueLocationSheet, {
      props: { location: place('a'), day: '2026-10-12', open: true },
      global: { plugins: [i18n], stubs },
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="sheet-book-s-voucher"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="sheet-started-s-voucher"]').exists()).toBe(true)
    // Running the task, or a task without vouchers: helpers may still turn up.
    expect(wrapper.find('[data-testid="sheet-book-s-mine"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sheet-book-s-plain"]').exists()).toBe(true)
  })

  it('counts only the free places that can still be booked', async () => {
    vi.setSystemTime(new Date(2026, 9, 12, 12, 30))
    const later = { start_time: '14:00:00', end_time: '16:00:00' }
    const stat = { location_id: 'a', capacity: 4, booked: 0 }
    const text = async (shifts: LocationShiftRead[]) => {
      get.mockResolvedValueOnce({ data: shifts })
      const wrapper = mount(VenueLocationSheet, {
        props: { location: place('a'), day: '2026-10-12', open: true, stat: stat as never },
        global: { plugins: [i18n], stubs },
      })
      await flushPromises()
      return wrapper.get('[data-testid="location-open-slots"]').text()
    }
    expect(await text([shift('over'), { ...shift('later'), ...later }])).toContain('2')
    expect(await text([shift('over'), { ...shift('over-too') }])).toBe(
      i18n.global.t('venueMap.panel.noneLeft'),
    )
  })

  it("leaves out the generator's title, which repeats the task and the time", async () => {
    get.mockResolvedValueOnce({
      data: [
        { ...shift('s-gen'), title: 'Bar 10:00-12:00' },
        { ...shift('s-own'), title: 'Bar 2nd counter' },
      ],
    })
    const wrapper = mount(VenueLocationSheet, {
      props: { location: place('a'), day: '2026-10-12', open: true },
      global: { plugins: [i18n], stubs },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="sheet-shift-s-gen"]').text()).not.toContain('·')
    expect(wrapper.get('[data-testid="sheet-shift-s-own"]').text()).toContain('Bar 2nd counter')
  })
})
