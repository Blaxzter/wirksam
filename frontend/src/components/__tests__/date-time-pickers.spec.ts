// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import { CalendarDate, type DateValue, getLocalTimeZone, today } from '@internationalized/date'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Calendar } from '@/components/ui/calendar'
import { DatePicker } from '@/components/ui/date-picker'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { TimePicker } from '@/components/ui/time-picker'

import i18n from '@/locales/i18n'

/** What the app added to the stock pickers: names, a reachable day, tidy times. */

const global = { plugins: [i18n] }

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Calendar', () => {
  const mountCalendar = (props: Record<string, unknown> = {}) =>
    mount(Calendar, {
      attachTo: document.body,
      props: { layout: 'month-and-year', locale: 'en', ...props },
      global,
    })
  type Mounted = ReturnType<typeof mountCalendar>

  /** The one day Tab reaches; the arrow keys start from it. */
  const reachable = (wrapper: Mounted) =>
    wrapper
      .findAll('[data-slot="calendar-cell-trigger"][tabindex="0"]')
      .map((day) => day.attributes('data-value'))

  it('opens on the chosen day', () => {
    const wrapper = mountCalendar({ modelValue: new CalendarDate(2027, 7, 20) })
    expect(reachable(wrapper)).toEqual(['2027-07-20'])
    wrapper.unmount()
  })

  it('opens on today without one', () => {
    const wrapper = mountCalendar()
    expect(reachable(wrapper)).toEqual([today(getLocalTimeZone()).toString()])
    wrapper.unmount()
  })

  it('opens on the nearest day that may be chosen when today may not', () => {
    const later = mountCalendar({ minValue: new CalendarDate(2093, 3, 29) })
    expect(reachable(later)).toEqual(['2093-03-29'])
    later.unmount()

    const earlier = mountCalendar({ maxValue: new CalendarDate(2020, 5, 4) })
    expect(reachable(earlier)).toEqual(['2020-05-04'])
    earlier.unmount()
  })

  it('keeps a day in reach after paging away from the first month and back', async () => {
    const wrapper = mountCalendar({ minValue: new CalendarDate(2093, 3, 29) })
    await wrapper.get('[data-slot="calendar-next-button"]').trigger('click')
    expect(reachable(wrapper)).toEqual(['2093-04-01'])
    await wrapper.get('[data-slot="calendar-prev-button"]').trigger('click')
    expect(reachable(wrapper)).toEqual(['2093-03-29'])
    wrapper.unmount()
  })

  it('offers no month that has nothing to choose', () => {
    const wrapper = mountCalendar({
      minValue: new CalendarDate(2093, 3, 29),
      maxValue: new CalendarDate(2093, 5, 1),
    })
    const open = wrapper
      .get('select[aria-label="Month"]')
      .findAll('option:not([disabled])')
      .map((option) => option.text())
    expect(open).toEqual(['Mar', 'Apr', 'May'])
    wrapper.unmount()
  })

  it('has its month and year menus stand on the month shown', async () => {
    const wrapper = mountCalendar({ modelValue: new CalendarDate(2027, 12, 20) })
    const month = wrapper.get<HTMLSelectElement>('select[aria-label="Month"]')
    const year = wrapper.get<HTMLSelectElement>('select[aria-label="Year"]')
    const shown = () => [month, year].map((s) => s.element.selectedOptions[0]?.text)
    expect(shown()).toEqual(['Dec', '2027'])

    await wrapper.get('[data-slot="calendar-next-button"]').trigger('click')
    expect(shown()).toEqual(['Jan', '2028'])

    await year.setValue(2026)
    await month.setValue(3)
    expect(shown()).toEqual(['Mar', '2026'])
    expect(wrapper.find('[data-value="2026-03-15"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('names its controls in the language of the app', () => {
    i18n.global.locale.value = 'de'
    const wrapper = mountCalendar({ locale: 'de' })
    for (const name of ['Voriger Monat', 'Nächster Monat', 'Monat', 'Jahr']) {
      expect(wrapper.find(`[aria-label="${name}"]`).exists()).toBe(true)
    }
    wrapper.unmount()
  })
})

describe('DatePicker', () => {
  const mountPicker = (attrs: Record<string, unknown>, modelValue?: DateValue) =>
    mount(DatePicker, { attachTo: document.body, props: { modelValue }, attrs, global })

  it('puts the id and the ARIA attributes on the button', () => {
    const wrapper = mountPicker({
      id: 'start',
      'aria-labelledby': 'start-label',
      'aria-describedby': 'start-hint',
      'aria-invalid': true,
    })
    const button = wrapper.get('button')
    expect(button.attributes()).toMatchObject({
      id: 'start',
      'aria-labelledby': 'start-label',
      'aria-invalid': 'true',
    })
    expect(button.attributes('aria-describedby')).toContain('start-hint')
    wrapper.unmount()
  })

  it('keeps the chosen day when it is clicked once more, and closes', async () => {
    const update = vi.fn()
    const wrapper = mount(DatePicker, {
      attachTo: document.body,
      props: { modelValue: new CalendarDate(2027, 1, 2), 'onUpdate:modelValue': update },
      global,
    })
    await wrapper.get('button').trigger('click')
    await flushPromises()
    document.querySelector<HTMLElement>('[data-value="2027-01-02"]')!.click()
    await flushPromises()
    expect(update).not.toHaveBeenCalled()
    expect(wrapper.get('button').attributes('aria-expanded')).toBe('false')
    wrapper.unmount()
  })

  it('still reads out the chosen date once a label names the button', () => {
    const wrapper = mountPicker({ 'aria-label': 'Start date' }, new CalendarDate(2027, 1, 2))
    const described = wrapper.get('button').attributes('aria-describedby')!
    expect(document.getElementById(described)?.textContent).toBe('Jan 2, 2027')
    wrapper.unmount()
  })

  it('describes nothing twice while its own text is its name', () => {
    const wrapper = mountPicker({}, new CalendarDate(2027, 1, 2))
    expect(wrapper.get('button').attributes('aria-describedby')).toBeUndefined()
    wrapper.unmount()
  })
})

describe('TimePicker', () => {
  function mountPicker(modelValue = '', attrs: Record<string, unknown> = {}) {
    const wrapper = mount(TimePicker, {
      attachTo: document.body,
      props: {
        modelValue,
        'onUpdate:modelValue': (value: string) => wrapper.setProps({ modelValue: value }),
      },
      attrs,
      global,
    })
    return wrapper
  }
  const sent = (wrapper: ReturnType<typeof mountPicker>) =>
    (wrapper.emitted('update:modelValue') ?? []).map(([value]) => value)

  it.each(['9', '9:00', '0900'])('turns %s into 09:00 when the field is left', async (typed) => {
    const wrapper = mountPicker()
    const input = wrapper.get('input')
    await input.setValue(typed)
    expect(sent(wrapper)).toEqual([])

    await input.trigger('blur')

    expect(sent(wrapper)).toEqual(['09:00'])
    expect(input.element.value).toBe('09:00')
    wrapper.unmount()
  })

  it('does so on Enter too, before the form is sent', async () => {
    const wrapper = mountPicker()
    await wrapper.get('input').setValue('18')
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    expect(sent(wrapper)).toEqual(['18:00'])
    wrapper.unmount()
  })

  it('says at the field that something is no time, and holds none meanwhile', async () => {
    const wrapper = mountPicker('18:00', { id: 'end', 'aria-describedby': 'hint' })
    const input = wrapper.get('input')
    await input.setValue('late')
    await input.trigger('blur')

    expect(sent(wrapper)).toEqual([''])
    expect(input.element.value).toBe('late')
    expect(input.element.validity.customError).toBe(true)
    expect(input.attributes()).toMatchObject({ id: 'end', 'aria-invalid': 'true' })
    const [hint, error] = input.attributes('aria-describedby')!.split(' ')
    expect(hint).toBe('hint')
    expect(document.getElementById(error!)?.textContent).toContain('like 09:00')

    await input.setValue('19:30')
    expect(input.attributes('aria-invalid')).toBeUndefined()
    expect(input.element.validity.customError).toBe(false)
    expect(sent(wrapper)).toEqual(['', '19:30'])
    wrapper.unmount()
  })

  it('may be emptied, and follows a time set from outside', async () => {
    const wrapper = mountPicker('18:00')
    const input = wrapper.get('input')
    await input.setValue('')
    await input.trigger('blur')
    expect(sent(wrapper)).toEqual([''])
    expect(input.attributes('aria-invalid')).toBeUndefined()

    await wrapper.setProps({ modelValue: '07:15' })
    expect(input.element.value).toBe('07:15')
    wrapper.unmount()
  })

  it('scrolls its list to the chosen time, or to the one before it', async () => {
    const wrapper = mountPicker('10:10')
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const index = [...(this.parentElement?.children ?? [])].indexOf(this)
        const top = this.tagName === 'BUTTON' ? index * 28 : 0
        return { top, left: 0, right: 0, bottom: top, width: 0, height: 0 } as DOMRect
      })

    await wrapper.get('input').trigger('focus')
    await flushPromises()
    await nextTick()

    const list = document.querySelector('.overflow-y-auto')!
    expect(list.children[20]!.textContent!.trim()).toBe('10:00')
    expect(list.scrollTop).toBe(20 * 28)
    rect.mockRestore()
    wrapper.unmount()
  })
})

describe('DateRangePicker', () => {
  const mountRange = (props: Record<string, unknown> = {}) =>
    mount(DateRangePicker, {
      attachTo: document.body,
      props: { dateFrom: '2026-12-01', dateTo: '2027-01-31', resetLabel: 'All dates', ...props },
      global,
    })

  it('has its reset beside the button, not inside it', async () => {
    const wrapper = mountRange()
    expect(wrapper.find('button button').exists()).toBe(false)
    expect(wrapper.text()).toContain('Dec 1, 2026 – Jan 31, 2027')

    await wrapper.get('[aria-label="All dates"]').trigger('click')

    expect(wrapper.emitted('update:dateFrom')).toEqual([[null]])
    expect(wrapper.emitted('update:dateTo')).toEqual([[null]])
    expect(document.activeElement).toBe(wrapper.get('button').element)
    wrapper.unmount()
  })

  it('has its month menu stand on the month shown', async () => {
    const wrapper = mountRange()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    const month = document.querySelector<HTMLSelectElement>('select[aria-label="Month"]')!
    expect(month.selectedOptions[0]?.text).toBe('Dec')
    wrapper.unmount()
  })

  it('offers no reset where there is nothing to reset', () => {
    const none = mountRange({ dateFrom: null, dateTo: null })
    expect(none.find('[aria-label="All dates"]').exists()).toBe(false)
    none.unmount()
    const standard = mountRange({ isDefault: true })
    expect(standard.find('[aria-label="All dates"]').exists()).toBe(false)
    standard.unmount()
  })
})
