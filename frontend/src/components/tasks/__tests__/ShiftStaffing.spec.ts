// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import ShiftStaffing from '@/components/tasks/ShiftStaffing.vue'

import type { ShiftCandidate, ShiftRequestRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * "Who has time?" in the shift dialog: free members first, one button each
 * (put on the shift when they allow it, ask otherwise), and the requests still
 * waiting for an answer, which can be withdrawn.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/lib/api-errors', () => ({
  toastApiError: vi.fn(),
  normalizeApiError: () => ({ message: 'x' }),
}))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function candidate(over: Partial<ShiftCandidate>): ShiftCandidate {
  return {
    user_id: 'u1',
    event_id: 'e1',
    role: 'member',
    joined_at: '2026-01-01T00:00:00',
    name: 'Anna',
    coverage: 'full',
    open_for_assignment: false,
    busy_with: null,
    may_book: true,
    booked_minutes: 0,
    is_free: true,
    is_booked: false,
    has_pending_request: false,
    ...over,
  }
}

const pending: ShiftRequestRead = {
  id: 'r1',
  shift_id: 's1',
  user_id: 'u3',
  requested_by_id: 'u9',
  status: 'pending',
  created_at: '2026-06-01T10:00:00',
  user_name: 'Carla',
}

function respond(candidates: ShiftCandidate[], requests: ShiftRequestRead[] = []) {
  api.get.mockImplementation(({ url }: { url: string }) =>
    Promise.resolve({ data: url.endsWith('/candidates') ? candidates : requests }),
  )
}

async function mountList(openPlaces = 2) {
  const wrapper = mount(ShiftStaffing, {
    props: { shiftId: 's1', openPlaces },
    global: { plugins: [i18n], stubs: { EventMemberPicker: true } },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'en'
  api.get.mockReset()
  api.post.mockReset()
  api.delete.mockReset()
  api.post.mockResolvedValue({ data: {} })
  api.delete.mockResolvedValue({ data: {} })
})

describe('ShiftStaffing', () => {
  it('lists only the free members, with their verdict', async () => {
    respond([
      candidate({ user_id: 'u1', name: 'Anna', open_for_assignment: true }),
      candidate({ user_id: 'u2', name: 'Ben', coverage: 'partial', booked_minutes: 90 }),
      candidate({ user_id: 'u4', name: 'Dora', is_free: false, coverage: 'none' }),
    ])
    const wrapper = await mountList()
    const rows = wrapper.findAll('[data-testid="shift-staffing-candidate"]')
    expect(rows.map((r) => r.text().split('Has')[0])).toEqual([
      expect.stringContaining('Anna'),
      expect.stringContaining('Ben'),
    ])
    expect(rows[1].text()).toContain('Has time for part of it · 1.5 h booked so far')
  })

  it('puts someone open for assignment on the shift and tells the dialog', async () => {
    respond([candidate({ open_for_assignment: true })])
    const wrapper = await mountList()
    await wrapper.get('[data-testid="btn-assign"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith({ url: '/shifts/s1/assign', body: { user_id: 'u1' } })
    expect(wrapper.emitted('assigned')).toHaveLength(1)
  })

  it('asks everyone else', async () => {
    respond([candidate({})])
    const wrapper = await mountList()
    await wrapper.get('[data-testid="btn-ask"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith({ url: '/shifts/s1/requests', body: { user_id: 'u1' } })
    expect(wrapper.emitted('assigned')).toBeUndefined()
  })

  it('says so when nobody has time', async () => {
    respond([candidate({ is_free: false, coverage: 'unknown' })])
    const wrapper = await mountList()
    expect(wrapper.find('[data-testid="shift-staffing-none"]').exists()).toBe(true)
  })

  it('a full shift shows only the requests waiting, which can be withdrawn', async () => {
    respond([candidate({})], [pending])
    const wrapper = await mountList(0)
    expect(wrapper.find('[data-testid="shift-staffing-candidate"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="shift-staffing-pending"]').text()).toContain('Carla')
    await wrapper.get('[data-testid="btn-withdraw-request"]').trigger('click')
    await flushPromises()
    expect(api.delete).toHaveBeenCalledWith({ url: '/shift-requests/r1' })
  })
})
