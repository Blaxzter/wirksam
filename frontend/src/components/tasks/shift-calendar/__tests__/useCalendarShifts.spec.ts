// @vitest-environment jsdom
import { nextTick, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { CalendarTask } from '../types'
import { useCalendarShifts } from '../useCalendarShifts'

const api = vi.hoisted(() => ({ get: vi.fn() }))
const toastApiError = vi.hoisted(() => vi.fn())
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/lib/api-errors', () => ({ toastApiError }))

const task = (id: string, overrides: Partial<CalendarTask> = {}) =>
  ({
    id,
    name: id,
    start_date: '2099-07-01',
    end_date: '2099-07-10',
    total_shifts: 1,
    event_timezone: 'Europe/Berlin',
    ...overrides,
  }) as CalendarTask

const shift = (date: string) => ({ id: date, date, start_time: '10:00:00', end_time: '12:00:00' })

function setup(tasks: CalendarTask[], { loading = false, enabled = true } = {}) {
  const state = { tasks: ref(tasks), loading: ref(loading), enabled: ref(enabled) }
  const { plansOn } = useCalendarShifts({
    tasks: () => state.tasks.value,
    range: () => ({ from: '2099-07-01', to: '2099-07-07' }),
    loading: () => state.loading.value,
    enabled: () => state.enabled.value,
  })
  return { ...state, plansOn }
}

beforeEach(() => {
  api.get.mockReset()
  toastApiError.mockReset()
  api.get.mockResolvedValue({ data: { shifts: [shift('2099-07-02')] } })
})

describe('useCalendarShifts', () => {
  it('reads the shifts of every task that has some, for the dates on screen', async () => {
    const { plansOn } = setup([task('a'), task('b', { total_shifts: 0 })])
    expect(plansOn('2099-07-02').ready).toBe(false)
    await flushPromises()

    expect(api.get).toHaveBeenCalledExactlyOnceWith({
      url: '/tasks/a/shift-window',
      query: { start_date: '2099-07-01', days: 7 },
    })
    const day = plansOn('2099-07-02')
    expect([day.ready, day.plans.map((p) => p.task.id)]).toEqual([true, ['a']])
    expect(plansOn('2099-07-03')).toEqual({ ready: true, plans: [] })
  })

  it('keeps a task without a shift for whoever runs it, if asked', async () => {
    const { plansOn } = setup([task('b', { total_shifts: 0, can_manage: true })])
    await flushPromises()
    expect(plansOn('2099-07-02').plans).toEqual([])
    expect(plansOn('2099-07-02', { includeEmpty: true }).plans[0].state).toBe('none')
  })

  it('waits for the feed and stays quiet where nothing lists shifts', async () => {
    const { loading, enabled } = setup([task('a')], { loading: true, enabled: false })
    loading.value = false
    await flushPromises()
    expect(api.get).not.toHaveBeenCalled()
    enabled.value = true
    await nextTick()
    expect(api.get).toHaveBeenCalledOnce()
  })

  it('still names the task when its shifts cannot be read', async () => {
    api.get.mockRejectedValue(new Error('offline'))
    const { plansOn } = setup([task('a')])
    await flushPromises()
    expect(toastApiError).toHaveBeenCalledOnce()
    expect(plansOn('2099-07-02').plans[0].state).toBe('unknown')
  })

  it('drops an answer that a newer question has overtaken', async () => {
    let first!: (v: unknown) => void
    api.get.mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
    const { tasks, plansOn } = setup([task('a')])
    tasks.value = [task('a')]
    await flushPromises()
    first({ data: { shifts: [] } })
    await flushPromises()
    expect(plansOn('2099-07-02').plans).toHaveLength(1)
  })
})
