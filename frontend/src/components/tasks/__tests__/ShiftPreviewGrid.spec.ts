// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PreviewShift } from '@/composables/useShiftPreview'

import ShiftPreviewGrid from '@/components/tasks/ShiftPreviewGrid.vue'

import i18n from '@/locales/i18n'

/**
 * The plan's shifts as toggles: leaving one out is a pressed button, and the
 * clone wizard's read-only grid has nothing to press.
 */

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { time_format: 'h24' } }) }))

const at = (startTime: string, endTime: string): PreviewShift => ({
  date: '2026-07-18',
  startTime,
  endTime,
  title: 'Bar',
})
const first = at('10:00', '12:00')
const second = at('12:00', '14:00')

function mountGrid(props: Record<string, unknown> = {}) {
  return mount(ShiftPreviewGrid, {
    props: {
      shiftsByDate: new Map([['2026-07-18', [first, second]]]),
      isShiftExcluded: (s: PreviewShift) => s.startTime === second.startTime,
      ...props,
    },
    global: { plugins: [i18n] },
  })
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('ShiftPreviewGrid', () => {
  it('offers each shift as a toggle that says what it leaves out', async () => {
    const w = mountGrid()
    const [a, b] = w.findAll('button')
    expect(a.attributes('aria-pressed')).toBe('false')
    expect(a.attributes('aria-label')).toBe('Leave out Sat, Jul 18, 10:00 - 12:00')
    expect(b.attributes('aria-pressed')).toBe('true')
    await a.trigger('click')
    expect(w.emitted('toggleExclusion')).toEqual([[first]])
  })

  it('counts only the shifts that stay', () => {
    expect(mountGrid().text()).toContain('1 shift')
  })

  it('marks bookings and shifts the task already has', () => {
    const w = mountGrid({
      getBookingCount: (s: PreviewShift) => (s.startTime === first.startTime ? 2 : 0),
      isDuplicate: (s: PreviewShift) => s.startTime === first.startTime,
    })
    const label = w.find('button').attributes('aria-label')
    expect(label).toContain('2 booked')
    expect(label).toContain('already there')
    expect(w.find('button').text()).toContain('already there')
  })

  it('has nothing to press when read-only', async () => {
    const w = mountGrid({ readonly: true })
    expect(w.find('button').exists()).toBe(false)
    await w.find('[data-testid="preview-shift"]').trigger('click')
    expect(w.emitted('toggleExclusion')).toBeUndefined()
  })
})
