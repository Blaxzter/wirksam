// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { afterEach, describe, expect, it, vi } from 'vitest'

import ReportingBookingsChart from '@/components/admin/reporting/ReportingBookingsChart.vue'
import ReportingOverviewCards from '@/components/admin/reporting/ReportingOverviewCards.vue'

import type { ReportingOverviewStats } from '@/client/types.gen'
import i18n from '@/locales/i18n'

// The drawing itself needs a real browser; the numbers beside it do not.
vi.mock('@unovis/vue', () => {
  const stub = { template: '<div><slot /></div>' }
  return {
    VisAxis: stub,
    VisCrosshair: stub,
    VisStackedBar: stub,
    VisTooltip: stub,
    VisXYContainer: stub,
  }
})

const plain = (text: string) => text.replace(/[\s\u00a0\u202f]+/g, ' ')

afterEach(() => {
  i18n.global.locale.value = 'en'
})

describe('ReportingOverviewCards', () => {
  const overview = {
    total_bookings: 2004,
    confirmed_bookings: 2002,
    cancelled_bookings: 2,
    fill_rate: 75.9,
    total_shift_capacity: 2638,
    total_tasks: 8,
    total_shifts: 1,
    filled_shifts: 1,
    active_volunteers: 10,
    total_volunteers: 15,
    cancellation_rate: 0.1,
  } as ReportingOverviewStats

  it('writes numbers the German way', () => {
    i18n.global.locale.value = 'de'
    const text = plain(
      mount(ReportingOverviewCards, { props: { overview }, global: { plugins: [i18n] } }).text(),
    )
    expect(text).toContain('75,9 %')
    expect(text).toContain('2.002 bestätigt · 2 storniert')
    expect(text).toContain('2.002 von 2.638 Plätzen gebucht')
    expect(text).toContain('1 Schicht · 1 mit Buchungen')
  })

  it('writes them the English way', () => {
    const text = plain(
      mount(ReportingOverviewCards, { props: { overview }, global: { plugins: [i18n] } }).text(),
    )
    expect(text).toContain('75.9%')
    expect(text).toContain('2,002 confirmed · 2 cancelled')
  })
})

describe('ReportingBookingsChart', () => {
  const trend = [
    { date: '2026-12-24', confirmed: 5, cancelled: 1 },
    { date: '2026-12-26', confirmed: 2, cancelled: 0 },
  ]
  const mountChart = (points = trend) =>
    mount(ReportingBookingsChart, { props: { trend: points }, global: { plugins: [i18n] } })

  it('gives the numbers as a table, without the empty days', () => {
    const rows = mountChart().findAll('[data-testid="trend-table"] tbody tr')
    expect(rows.map((r) => plain(r.text()))).toHaveLength(2)
    expect(rows[0]!.findAll('td').map((c) => c.text())).toEqual(['5', '1'])
    expect(rows[0]!.get('th').text()).toContain('December 24, 2026')
  })

  it('says which of day and month is chosen', async () => {
    const w = mountChart()
    const day = w.get('[data-testid="btn-trend-day"]')
    const month = w.get('[data-testid="btn-trend-month"]')
    expect(day.attributes('aria-pressed')).toBe('true')
    await month.trigger('click')
    expect(day.attributes('aria-pressed')).toBe('false')
    expect(month.attributes('aria-pressed')).toBe('true')
    expect(w.findAll('[data-testid="trend-table"] tbody tr')).toHaveLength(1)
  })

  it('starts by month when the days are too many', () => {
    const w = mountChart([
      { date: '2026-10-01', confirmed: 1, cancelled: 0 },
      { date: '2026-12-26', confirmed: 2, cancelled: 0 },
    ])
    expect(w.get('[data-testid="btn-trend-month"]').attributes('aria-pressed')).toBe('true')
  })
})
