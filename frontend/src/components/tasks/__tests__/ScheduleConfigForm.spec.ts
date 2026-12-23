// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { describe, expect, it, vi } from 'vitest'

import ScheduleConfigForm from '@/components/tasks/ScheduleConfigForm.vue'

import i18n from '@/locales/i18n'

/**
 * The soft hint that a task's daily window lies outside the event's default
 * hours. The event's window may run past midnight (#85); a task's may not,
 * which the form says instead.
 */

vi.mock('@/composables/useFormatters', () => ({
  useFormatters: () => ({ formatDateLabel: (d: string) => d }),
}))

const stub = { template: '<div />' }

function mountForm(
  event: [string, string] | null,
  task: [string, string],
  props: Record<string, unknown> = {},
) {
  return mount(ScheduleConfigForm, {
    props: {
      hasRemainder: false,
      availableDates: [],
      eventStartTime: event?.[0] ?? null,
      eventEndTime: event?.[1] ?? null,
      defaultStartTime: task[0],
      defaultEndTime: task[1],
      shiftDurationMinutes: 120,
      peoplePerShift: 1,
      remainderMode: 'drop',
      overrides: [],
      ...props,
    },
    global: {
      plugins: [i18n],
      stubs: { TimePicker: stub, Select: stub, RadioGroup: stub, RadioGroupItem: stub },
    },
  })
}

const outside = (w: ReturnType<typeof mountForm>) =>
  w.find('[data-testid="task-outside-event-window"]').exists()

describe('ScheduleConfigForm, outside the event window', () => {
  it('says nothing without an event window', () => {
    expect(outside(mountForm(null, ['06:00', '08:00']))).toBe(false)
  })

  it('compares a daytime task with a daytime window', () => {
    expect(outside(mountForm(['09:00:00', '17:00:00'], ['10:00', '12:00']))).toBe(false)
    expect(outside(mountForm(['09:00:00', '17:00:00'], ['16:00', '18:00']))).toBe(true)
  })

  it('understands an event window past midnight', () => {
    const evening: [string, string] = ['18:00:00', '02:00:00']
    expect(outside(mountForm(evening, ['20:00', '23:00']))).toBe(false)
    // The small hours of the evening before.
    expect(outside(mountForm(evening, ['00:00', '02:00']))).toBe(false)
    expect(outside(mountForm(evening, ['12:00', '14:00']))).toBe(true)
    expect(outside(mountForm(evening, ['01:00', '03:00']))).toBe(true)
  })

  it('says a task window cannot run past midnight', () => {
    const w = mountForm(['18:00:00', '02:00:00'], ['22:00', '01:00'])
    expect(w.find('[data-testid="task-window-ends-before-start"]').exists()).toBe(true)
    expect(outside(w)).toBe(false)
    const fine = mountForm(['18:00:00', '02:00:00'], ['22:00', '23:30'])
    expect(fine.find('[data-testid="task-window-ends-before-start"]').exists()).toBe(false)
  })

  it('names the window in the hint', () => {
    const w = mountForm(['18:00:00', '02:00:00'], ['12:00', '14:00'])
    expect(w.text()).toContain('18:00–02:00')
  })
})

describe('ScheduleConfigForm, what the server would refuse', () => {
  const has = (w: ReturnType<typeof mountForm>, id: string) =>
    w.find(`[data-testid="${id}"]`).exists()

  it('asks for at least one person per shift', () => {
    const day: [string, string] = ['10:00', '18:00']
    expect(has(mountForm(null, day), 'people-per-shift-error')).toBe(false)
    const w = mountForm(null, day, { peoplePerShift: '' })
    expect(has(w, 'people-per-shift-error')).toBe(true)
    const input = w.find('input[type="number"]')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(w.find(`label[for="${input.attributes('id')}"]`).exists()).toBe(true)
  })

  it('says when the shift is longer than the day', () => {
    expect(has(mountForm(null, ['10:00', '11:00']), 'task-no-shift-fits')).toBe(true)
    expect(has(mountForm(null, ['10:00', '12:00']), 'task-no-shift-fits')).toBe(false)
  })

  it('says when an exception ends before it starts', () => {
    const at = (startTime: string, endTime: string) => ({
      overrides: [{ date: '2026-07-18', startTime, endTime }],
      showOverrides: true,
    })
    const text = 'The end has to be after the start.'
    expect(mountForm(null, ['10:00', '18:00'], at('14:00', '12:00')).text()).toContain(text)
    expect(mountForm(null, ['10:00', '18:00'], at('12:00', '14:00')).text()).not.toContain(text)
  })
})
