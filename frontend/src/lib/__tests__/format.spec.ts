// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  firstName,
  firstNamesPreview,
  formatDate,
  formatHours,
  parseTimeInput,
  telHref,
} from '@/lib/format'
import i18n from '@/locales/i18n'

/**
 * `formatDate` is a one-liner, but the thing it delegates to —
 * `Date#toLocaleDateString(locale)` — changes its output shape with the active
 * i18n locale. These tests drive the real i18n instance (rather than mocking
 * it) so a regression in how the locale reaches `toLocaleDateString` is caught.
 *
 * Dates are written without a timezone designator on purpose: per spec a
 * date-time form with no offset is parsed as *local* time, so the calendar day
 * is the same no matter which timezone the test runner sits in.
 */
const LOCAL_NOON = '2024-03-05T12:00:00'

describe('formatDate', () => {
  const originalLocale = i18n.global.locale.value

  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  afterEach(() => {
    i18n.global.locale.value = originalLocale
  })

  it('formats using the en locale (month first, slash separated)', () => {
    i18n.global.locale.value = 'en'

    expect(formatDate(LOCAL_NOON)).toBe('Mar 5, 2024')
  })

  it('formats using the de locale (day first, dot separated)', () => {
    i18n.global.locale.value = 'de'

    expect(formatDate(LOCAL_NOON)).toBe('05.03.2024')
  })

  it('picks up the locale at call time, not at import time', () => {
    i18n.global.locale.value = 'en'
    const asEnglish = formatDate(LOCAL_NOON)

    i18n.global.locale.value = 'de'
    const asGerman = formatDate(LOCAL_NOON)

    expect(asEnglish).toBe('Mar 5, 2024')
    expect(asGerman).toBe('05.03.2024')
    expect(asEnglish).not.toBe(asGerman)
  })

  it('accepts a full ISO timestamp with an offset', () => {
    i18n.global.locale.value = 'en'

    // Midday UTC stays on the same calendar day for every realistic runner TZ.
    expect(formatDate('2024-12-24T12:00:00Z')).toBe('Dec 24, 2024')
  })

  it('accepts a date-only string', () => {
    i18n.global.locale.value = 'de'

    // Date-only strings are parsed as UTC midnight, so only the shape (and the
    // year) can be pinned without assuming the runner's timezone.
    expect(formatDate('2024-03-05')).toMatch(/^\d{1,2}\.\d{1,2}\.\d{4}$/)
    expect(formatDate('2024-03-05')).toContain('2024')
  })

  it('returns "Invalid Date" instead of throwing for an unparseable string', () => {
    i18n.global.locale.value = 'en'
    expect(() => formatDate('nonsense')).not.toThrow()
    expect(formatDate('nonsense')).toBe('Invalid Date')

    i18n.global.locale.value = 'de'
    expect(formatDate('nonsense')).toBe('Invalid Date')
  })

  it('returns "Invalid Date" for an empty string', () => {
    expect(formatDate('')).toBe('Invalid Date')
  })
})

describe('formatHours', () => {
  const originalLocale = i18n.global.locale.value

  afterEach(() => {
    i18n.global.locale.value = originalLocale
  })

  it('renders whole and fractional hours with the locale separator', () => {
    i18n.global.locale.value = 'en'
    expect(formatHours(0)).toBe('0')
    expect(formatHours(240)).toBe('4')
    expect(formatHours(450)).toBe('7.5')
    expect(formatHours(45)).toBe('0.75')

    i18n.global.locale.value = 'de'
    expect(formatHours(450)).toBe('7,5')
  })

  it('rounds to two decimals', () => {
    i18n.global.locale.value = 'en'
    expect(formatHours(10)).toBe('0.17')
  })
})

describe('telHref', () => {
  it('keeps only the digits and a leading plus', () => {
    expect(telHref('+49 170 5551234')).toBe('tel:+491705551234')
    expect(telHref('0171 / 123 45 67')).toBe('tel:01711234567')
    expect(telHref('0171-123.45.67')).toBe('tel:01711234567')
  })

  it('drops the "(0)" after a country code, which would dial the wrong number', () => {
    expect(telHref('+49 (0)171 1234567')).toBe('tel:+491711234567')
    expect(telHref('0049 (0) 171 1234567')).toBe('tel:00491711234567')
  })

  it('keeps the zero of an area code in brackets when there is no country code', () => {
    expect(telHref('(0171) 1234567')).toBe('tel:01711234567')
    expect(telHref('(0) 171 1234567')).toBe('tel:01711234567')
  })

  it('returns null when nothing is left to dial', () => {
    expect(telHref('ask at the desk')).toBeNull()
    expect(telHref('  ')).toBeNull()
    expect(telHref(null)).toBeNull()
    expect(telHref(undefined)).toBeNull()
  })
})

describe('firstName', () => {
  it('takes the first word, skipping a "[DEMO]" style prefix', () => {
    expect(firstName('[DEMO] Carla Meier')).toBe('Carla')
    expect(firstName('Sven')).toBe('Sven')
  })

  it('ignores extra spaces around and between the words', () => {
    expect(firstName('  Carla   Meier ')).toBe('Carla')
    expect(firstName('  [DEMO]   Carla Meier')).toBe('Carla')
  })

  it('falls back to the whole name when nothing is left after the prefix', () => {
    expect(firstName('[DEMO]')).toBe('[DEMO]')
    expect(firstName('')).toBe('')
  })
})

describe('firstNamesPreview', () => {
  it('gives the first names of the first few and counts the rest', () => {
    expect(firstNamesPreview(['Tomas Neruda', 'Adaeze Okafor'], 3)).toEqual({
      shown: ['Tomas', 'Adaeze'],
      more: 0,
    })
    expect(firstNamesPreview(['Vroni A', 'Yuki B', 'Ben C', 'Sina D'], 2)).toEqual({
      shown: ['Vroni', 'Yuki'],
      more: 2,
    })
  })

  it('counts someone without a name without writing them out', () => {
    expect(firstNamesPreview([null, 'Tomas Neruda', '  ', undefined], 3)).toEqual({
      shown: ['Tomas'],
      more: 3,
    })
  })

  it('skips a "[DEMO]" prefix and keeps an address to the part before the @', () => {
    expect(firstNamesPreview(['[DEMO] Carla Meier', 'jonas.weber@example.org'], 3)).toEqual({
      shown: ['Carla', 'jonas.weber'],
      more: 0,
    })
    expect(firstNamesPreview(['@example.org'], 3).shown).toEqual(['@example.org'])
  })

  it('is empty for nobody, and for a limit of zero or less', () => {
    expect(firstNamesPreview([], 3)).toEqual({ shown: [], more: 0 })
    expect(firstNamesPreview(['Tomas'], 0)).toEqual({ shown: [], more: 1 })
    expect(firstNamesPreview(['Tomas'], -1)).toEqual({ shown: [], more: 1 })
  })
})

describe('parseTimeInput', () => {
  it.each([
    ['9', '09:00'],
    ['9:00', '09:00'],
    ['0900', '09:00'],
    ['930', '09:30'],
    [' 14:30 ', '14:30'],
    ['9.15', '09:15'],
    ['9h30', '09:30'],
    ['9 Uhr', '09:00'],
    ['9pm', '21:00'],
    ['9:30 p.m.', '21:30'],
    ['12am', '00:00'],
    ['12 PM', '12:00'],
    ['24:00', '00:00'],
    ['0', '00:00'],
  ])('reads %s as %s', (typed, time) => {
    expect(parseTimeInput(typed)).toBe(time)
  })

  it.each(['', 'soon', '25', '24:30', '9:60', '9:5', '13pm', '0am', '9-11', '12345'])(
    'has no time for "%s"',
    (typed) => {
      expect(parseTimeInput(typed)).toBeNull()
    },
  )
})
