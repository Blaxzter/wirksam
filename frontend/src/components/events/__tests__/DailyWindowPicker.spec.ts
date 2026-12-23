// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Select, SelectTrigger } from '@/components/ui/select'

import DailyWindowPicker from '@/components/events/DailyWindowPicker.vue'

import i18n from '@/locales/i18n'

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: null }) }))

function mountPicker(props: { from: number; to: number; trackStart?: number }) {
  return mount(DailyWindowPicker, {
    props: { days: [new Date(2026, 11, 23)], excludedDays: new Set<number>(), ...props },
    global: { plugins: [i18n], stubs: { ScrollRow: { template: '<div><slot /></div>' } } },
  })
}
const pick = (w: ReturnType<typeof mountPicker>, which: 'from' | 'to', hour: number) =>
  w.findAllComponents(Select)[which === 'from' ? 0 : 1].vm.$emit('update:modelValue', String(hour))

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('DailyWindowPicker', () => {
  it('has a labelled field for either end', () => {
    const w = mountPicker({ from: 9, to: 17 })
    const labels = w.findAllComponents(SelectTrigger).map((trigger) => {
      const id = trigger.attributes('id')
      return [w.get(`label[for="${id}"]`).text(), trigger.text()]
    })
    expect(labels).toEqual([
      ['From', '09:00'],
      ['To', '17:00'],
    ])
  })

  it('changes one end at a time', () => {
    const w = mountPicker({ from: 9, to: 17 })
    pick(w, 'from', 11)
    expect(w.emitted('update:from')).toEqual([[11]])
    expect(w.emitted('update:to')).toBeUndefined()
  })

  it('takes the other end along when they would cross, inside the 24 hours', () => {
    const w = mountPicker({ from: 9, to: 12 })
    pick(w, 'from', 14)
    pick(w, 'from', 23)
    expect(w.emitted('update:to')).toEqual([[17], [24]])
    pick(w, 'to', 8)
    pick(w, 'to', 1)
    expect(w.emitted('update:from')).toEqual([[14], [23], [5], [0]])
  })

  it('names a day with its date and hours', () => {
    const w = mountPicker({ from: 22, to: 26, trackStart: 12 })
    expect(w.get('[data-testid="daily-day-0"]').attributes('aria-label')).toBe(
      'Wed, Dec 23, 22:00–02:00',
    )
    expect(w.get('[data-testid="daily-ends-next-day"]').text()).toBe('the next morning')
  })
})
