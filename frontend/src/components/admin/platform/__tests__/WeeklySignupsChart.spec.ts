// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it } from 'vitest'

import WeeklySignupsChart from '@/components/admin/platform/WeeklySignupsChart.vue'

import type { WeeklySignups } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * New accounts per week: bars scaled to the busiest week, the number of a week
 * on hover or with the arrow keys, a summary for screen readers, and a plain
 * sentence when no account came in at all.
 */

const weeks = (counts: number[]): WeeklySignups[] =>
  counts.map((count, i) => ({
    week_start: `2026-10-${String(i + 1).padStart(2, '0')}`,
    iso_year: 2026,
    iso_week: 39 + i,
    count,
  }))

const tip = (w: ReturnType<typeof mount>) => w.get('[data-testid="overview-chart-tip"]').text()

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('WeeklySignupsChart', () => {
  it('scales the bars to the busiest week and sums the chart up for screen readers', () => {
    const w = mount(WeeklySignupsChart, {
      props: { weeks: weeks([9, 14, 12, 18, 16, 22, 19, 27, 24, 33, 41, 31]) },
      global: { plugins: [i18n] },
    })
    const bars = w.findAll('[data-testid="overview-chart-bar"] > div')
    expect(bars).toHaveLength(12)
    // 41 rounds up to a scale of 42.
    expect(bars[10]!.attributes('style')).toContain(`height: ${(41 / 42) * 100}%`)
    expect(w.get('[data-testid="overview-chart-bars"]').attributes('aria-label')).toBe(
      'Bar chart: new accounts per calendar week, week 39 to week 50, between 9 and 41 a week',
    )
    expect(w.text()).toContain('Wk 39')
    expect(w.text()).toContain('Wk 50')
    expect(tip(w)).toBe('Point at a bar to see that week’s number.')
  })

  it('names the week under the pointer or the arrow keys', async () => {
    const w = mount(WeeklySignupsChart, {
      props: { weeks: weeks([1, 2, 3]) },
      global: { plugins: [i18n] },
    })
    await w.findAll('[data-testid="overview-chart-bar"]')[0]!.trigger('mouseenter')
    expect(tip(w)).toBe('Week 39: 1 new account')

    const chart = w.get('[data-testid="overview-chart-bars"]')
    await chart.trigger('blur')
    await chart.trigger('focus')
    expect(tip(w)).toBe('Week 41: 3 new accounts')
    await chart.trigger('keydown', { key: 'ArrowLeft' })
    expect(tip(w)).toBe('Week 40: 2 new accounts')
    await chart.trigger('keydown', { key: 'Home' })
    expect(tip(w)).toBe('Week 39: 1 new account')
    await chart.trigger('keydown', { key: 'End' })
    await chart.trigger('keydown', { key: 'ArrowRight' })
    expect(tip(w)).toBe('Week 41: 3 new accounts')
    await chart.trigger('keydown', { key: 'a' })
    expect(tip(w)).toBe('Week 41: 3 new accounts')
  })

  it('says so when no new accounts came in', () => {
    const w = mount(WeeklySignupsChart, {
      props: { weeks: weeks(Array(12).fill(0)) },
      global: { plugins: [i18n] },
    })
    expect(tip(w)).toBe('No new accounts in the last 12 weeks.')
  })
})
