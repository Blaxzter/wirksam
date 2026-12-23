// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { CalendarDate } from '@internationalized/date'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SingleShiftDialog from '@/components/tasks/detail/SingleShiftDialog.vue'

import type { TaskRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * "Add single shift": filled in from the task, checked before it is sent, and
 * allowed to run past midnight, which the task's own schedule is not.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

const task = {
  id: 't1',
  name: 'Bar',
  event_id: 'e1',
  start_date: '2026-07-18',
  end_date: '2026-07-19',
  location: 'Foyer',
  location_id: 'l1',
  category: 'Food',
  people_per_shift: 3,
} as TaskRead

const passthrough = { template: '<div><slot /></div>' }
const field = {
  props: ['modelValue', 'minValue', 'maxValue'],
  emits: ['update:modelValue'],
  template: '<input :value="modelValue" />',
}

async function open(overrides: Partial<TaskRead> = {}) {
  const w = mount(SingleShiftDialog, {
    props: { open: true, task: { ...task, ...overrides } },
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        ResponsiveDialog: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        ResponsiveDialogContent: passthrough,
        ResponsiveDialogHeader: passthrough,
        ResponsiveDialogTitle: passthrough,
        ResponsiveDialogDescription: passthrough,
        ResponsiveDialogBody: passthrough,
        ResponsiveDialogFooter: passthrough,
        DatePicker: { ...field, name: 'DatePicker', template: '<button type="button" />' },
        TimePicker: { ...field, name: 'TimePicker' },
        LocationPicker: true,
      },
    },
  })
  await flushPromises()
  return w
}

async function fill(w: Awaited<ReturnType<typeof open>>, start: string, end: string) {
  w.getComponent({ name: 'DatePicker' }).vm.$emit(
    'update:modelValue',
    new CalendarDate(2026, 7, 18),
  )
  const [from, to] = w.findAllComponents({ name: 'TimePicker' })
  from.vm.$emit('update:modelValue', start)
  to.vm.$emit('update:modelValue', end)
  await flushPromises()
}

beforeEach(() => {
  document.body.innerHTML = ''
  i18n.global.locale.value = 'en'
  vi.clearAllMocks()
  api.get.mockResolvedValue({
    data: { id: 'e1', start_date: '2026-07-17', end_date: '2026-07-20' },
  })
  api.post.mockResolvedValue({ data: {} })
})

describe('SingleShiftDialog', () => {
  it('starts from the task and offers only the days of its event', async () => {
    const w = await open()
    expect((w.find('input[type="number"]').element as HTMLInputElement).value).toBe('3')
    const picker = w.getComponent({ name: 'DatePicker' })
    expect(String(picker.props('minValue'))).toBe('2026-07-17')
    expect(String(picker.props('maxValue'))).toBe('2026-07-20')
  })

  it('says what is missing and goes to the first field, sending nothing', async () => {
    const w = await open()
    expect(w.text()).not.toContain('Please')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(api.post).not.toHaveBeenCalled()
    expect(w.findAll('[aria-invalid="true"]')).toHaveLength(3)
    expect(document.activeElement).toBe(w.getComponent({ name: 'DatePicker' }).element)
  })

  it('names the shift like the generated ones when it has no title', async () => {
    const w = await open()
    await fill(w, '18:00', '20:00')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(api.post.mock.calls[0][0].body).toMatchObject({
      task_id: 't1',
      title: 'Bar 18:00-20:00',
      date: '2026-07-18',
      start_time: '18:00',
      end_time: '20:00',
      location_id: 'l1',
      category: 'Food',
      max_bookings: 3,
    })
    expect(w.emitted('created')).toHaveLength(1)
    expect(w.emitted('update:open')).toEqual([[false]])
  })

  it('lets a shift run past midnight and says so', async () => {
    const w = await open()
    await fill(w, '22:00', '02:00')
    expect(w.text()).toContain('ends the next day')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(api.post).toHaveBeenCalledOnce()
  })

  it('stays open when the server refuses', async () => {
    api.post.mockRejectedValue(new Error('no'))
    const w = await open({ end_date: '2026-07-18' })
    await fill(w, '18:00', '20:00')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.emitted('update:open')).toBeUndefined()
  })
})
