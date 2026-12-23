// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { describe, expect, it } from 'vitest'

import AuthShiftMotif from '@/components/auth/AuthShiftMotif.vue'

import i18n from '@/locales/i18n'

describe('AuthShiftMotif', () => {
  it.each([
    ['en', ['Fri', 'Sat', 'Sun']],
    ['de', ['Fr', 'Sa', 'So']],
  ] as const)('names the days in %s', (locale, days) => {
    i18n.global.locale.value = locale
    const wrapper = mount(AuthShiftMotif, { global: { plugins: [i18n] } })
    expect(wrapper.findAll('p').map((day) => day.text())).toEqual(days)
  })
})
