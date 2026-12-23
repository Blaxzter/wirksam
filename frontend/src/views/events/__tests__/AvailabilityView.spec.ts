// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import i18n from '@/locales/i18n'
import AvailabilityView from '@/views/events/AvailabilityView.vue'

/**
 * The availability page for an evening event (18:00–02:00, #85): the hours
 * after midnight sit below the evening in the same column, and an evening is
 * saved as one row on its own date.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }))
const store = vi.hoisted(() => ({
  selectedEventId: 'e1',
  selectedEvent: null as unknown,
  profile: { id: 'u1' },
  canManageEvent: () => false,
}))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => store }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => ({ confirmDestructive: vi.fn() }) }))
vi.mock('@/composables/useFormatters', () => ({
  useFormatters: () => ({ formatDateLabel: (d: string) => d }),
}))
const unsaved = vi.hoisted(() => ({ isDirty: () => false as boolean }))
vi.mock('@/composables/useUnsavedChanges', () => ({
  useUnsavedChanges: (isDirty: () => boolean) => {
    unsaved.isDirty = isDirty
  },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

const passThrough = { template: '<div><slot /></div>' }

function evening(saved: unknown) {
  store.selectedEvent = {
    id: 'e1',
    name: 'Night market',
    start_date: '2027-07-02',
    end_date: '2027-07-03',
    default_start_time: '18:00:00',
    default_end_time: '02:00:00',
  }
  api.get.mockImplementation(async () => {
    if (!saved) throw new Error('404')
    return { data: saved }
  })
}

async function mountView() {
  const w = mount(AvailabilityView, {
    global: { plugins: [i18n], stubs: { HintTooltip: passThrough, ScrollRow: passThrough } },
  })
  await flushPromises()
  return w
}

const column = (w: Awaited<ReturnType<typeof mountView>>, day: number) =>
  w.findAll(`[data-cell][data-day="${day}"]`)

const painted = (w: Awaited<ReturnType<typeof mountView>>, day: number) =>
  column(w, day)
    .filter((c) => c.classes().includes('bg-primary'))
    .map((c) => Number(c.attributes('data-hour')))

beforeEach(() => {
  vi.clearAllMocks()
  i18n.global.locale.value = 'en'
  api.post.mockImplementation(async ({ body }) => ({ data: { ...body, id: 'a1' } }))
})

describe('AvailabilityView across midnight', () => {
  it('lists the hours after midnight below the evening', async () => {
    evening(null)
    const w = await mountView()
    expect(column(w, 0).map((c) => Number(c.attributes('data-hour')))).toEqual([
      18, 19, 20, 21, 22, 23, 0, 1,
    ])
  })

  it('saves a whole evening as one row on its date, with the assignment switch', async () => {
    evening(null)
    const w = await mountView()
    const header = column(w, 0)[0].element.parentElement!.querySelector('button')!
    header.click()
    await flushPromises()
    expect(painted(w, 0)).toHaveLength(8)

    await w.get('[data-testid="switch-open-for-assignment"]').trigger('click')
    await w.get('[data-testid="btn-save"]').trigger('click')
    await flushPromises()

    expect(api.post).toHaveBeenCalledOnce()
    expect(api.post.mock.calls[0][0].body).toEqual({
      availability_type: 'specific_dates',
      dates: [{ date: '2027-07-02', start_time: '18:00:00', end_time: '02:00:00' }],
      open_for_assignment: true,
    })
  })

  it('counts the switch as an unsaved change', async () => {
    evening({ availability_type: 'fully_available', available_dates: [] })
    const w = await mountView()
    expect(w.get('[data-testid="btn-save"]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid="switch-open-for-assignment"]').trigger('click')
    expect(w.get('[data-testid="btn-save"]').attributes('disabled')).toBeUndefined()
  })

  it('shows a row saved on the next date in the evening before', async () => {
    evening({
      availability_type: 'specific_dates',
      open_for_assignment: true,
      available_dates: [
        { id: 'd1', slot_date: '2027-07-03', start_time: '00:00:00', end_time: '02:00:00' },
        { id: 'd2', slot_date: '2027-07-03', start_time: '20:00:00', end_time: '21:00:00' },
      ],
    })
    const w = await mountView()
    expect(painted(w, 0)).toEqual([0, 1])
    expect(painted(w, 1)).toEqual([20])
    expect(w.get('[data-testid="switch-open-for-assignment"]').attributes('data-state')).toBe(
      'checked',
    )
  })

  it('shows a daily window past midnight as one range', async () => {
    evening({
      availability_type: 'time_range',
      default_start_time: '22:00:00',
      default_end_time: '02:00:00',
      available_dates: [],
    })
    const w = await mountView()
    expect(w.get('[data-testid="daily-day-0"]').text()).toContain('22:00–02:00')
    expect(w.find('[data-testid="daily-ends-next-day"]').exists()).toBe(true)
  })
})

describe('AvailabilityView: unsaved changes', () => {
  it('guards the page only while something is unsaved', async () => {
    evening(null)
    const w = mount(AvailabilityView, {
      global: { plugins: [i18n], stubs: { HintTooltip: passThrough, ScrollRow: passThrough } },
    })
    // Still loading: nothing of yours is on the page yet.
    expect(unsaved.isDirty()).toBe(false)
    await flushPromises()
    expect(unsaved.isDirty()).toBe(false)

    await column(w, 0)[0].trigger('click')
    expect(unsaved.isDirty()).toBe(true)

    await w.get('[data-testid="btn-save"]').trigger('click')
    await flushPromises()
    expect(unsaved.isDirty()).toBe(false)
    expect(toast.success).toHaveBeenCalledWith('Your availability is saved.')
  })

  it('moves focus to the title once saving has disabled the button', async () => {
    evening(null)
    const w = mount(AvailabilityView, {
      attachTo: document.body,
      global: { plugins: [i18n], stubs: { HintTooltip: passThrough, ScrollRow: passThrough } },
    })
    await flushPromises()
    await column(w, 0)[0].trigger('click')
    const save = w.get<HTMLElement>('[data-testid="btn-save"]')
    save.element.focus()
    await save.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.get('[data-testid="page-heading"]').element)
    w.unmount()
  })

  it('says "1 hour" and "1 day"', async () => {
    evening(null)
    const w = await mountView()
    const summary = () => w.get('[data-testid="section-my-availability"]').text()
    expect(summary()).toMatch(/0\s*hours\s*·\s*0\s*days/)
    await column(w, 0)[0].trigger('click')
    expect(summary()).toMatch(/1\s*hour\s*·\s*1\s*day(?!s)/)
  })

  it('can clear saved hours without a change before it', async () => {
    evening({
      availability_type: 'specific_dates',
      available_dates: [
        { id: 'd1', slot_date: '2027-07-02', start_time: '20:00:00', end_time: '21:00:00' },
      ],
    })
    const w = await mountView()
    await w.get('[data-testid="btn-clear-all"]').trigger('click')
    expect(painted(w, 0)).toEqual([])
    expect(w.get('[data-testid="btn-clear-all"]').attributes('disabled')).toBeDefined()
    expect(unsaved.isDirty()).toBe(true)
  })
})

describe('AvailabilityView on a phone', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: true,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('has one labelled save button, in a bar that says what is unsaved', async () => {
    evening(null)
    const w = await mountView()
    const bar = w.get('[data-testid="availability-save-bar"]')
    expect(bar.text()).toBe('Save changes')

    await column(w, 0)[0].trigger('click')
    expect(bar.text()).toContain('Unsaved changes')
    expect(w.findAll('[data-testid="btn-save"]')).toHaveLength(1)
    expect(w.get('[data-testid="btn-availability-menu"]').attributes('aria-label')).toBe(
      'More actions',
    )
  })
})
