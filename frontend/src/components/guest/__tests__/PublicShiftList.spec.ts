// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import PublicShiftList from '@/components/guest/PublicShiftList.vue'

import type { PublicDay, PublicShift } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * The shifts of a shared list by day. A shift whose task gives vouchers says
 * how many, in the organisers' preview too, and a shift without says nothing.
 */

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: null }) }))

function shift(overrides: Partial<PublicShift> = {}): PublicShift {
  return {
    id: 'shift-1',
    task_id: 'task-1',
    task_name: 'Bar',
    location: 'Hall',
    start_time: '10:00:00',
    end_time: '12:00:00',
    capacity: 2,
    free: 2,
    full: false,
    ...overrides,
  }
}

function mountList(shifts: PublicShift[], readonly = false, taken?: ReadonlySet<string>) {
  const days: PublicDay[] = [{ date: '2026-11-20', shifts }]
  return mount(PublicShiftList, {
    props: { days, showNames: false, readonly, taken },
    global: { plugins: [i18n] },
  })
}

const badges = (w: ReturnType<typeof mountList>) =>
  w.findAll('[data-testid="public-shift"]').map((row) => {
    const badge = row.find('[data-testid="public-shift-vouchers"]')
    return badge.exists() ? badge.text() : null
  })

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('PublicShiftList: vouchers', () => {
  it('shows the badge only above 0', () => {
    const w = mountList([
      shift({ vouchers: 1 }),
      shift({ id: 'shift-2', vouchers: 3 }),
      shift({ id: 'shift-3', vouchers: 0 }),
      shift({ id: 'shift-4' }),
    ])
    expect(badges(w)).toEqual(['1 voucher', '3 vouchers', null, null])
  })

  it('shows it in the organisers’ preview too', () => {
    const w = mountList([shift({ vouchers: 2 })], true)
    expect(badges(w)).toEqual(['2 vouchers'])
    expect(w.find('button').exists()).toBe(false)
  })

  it('reads in German', () => {
    i18n.global.locale.value = 'de'
    const w = mountList([shift({ vouchers: 1 }), shift({ id: 'shift-2', vouchers: 2 })])
    expect(badges(w)).toEqual(['1 Marke', '2 Marken'])
  })
})

describe('PublicShiftList: shifts the guest has', () => {
  it('says so in place of the button, also once nothing more can be picked', () => {
    const shifts = [shift({ free: 0, full: true }), shift({ id: 'shift-2' })]
    const w = mountList(shifts, false, new Set(['shift-1']))
    const rows = w.findAll('[data-testid="public-shift"]')
    expect(rows[0]!.get('[data-testid="public-shift-taken"]').text()).toBe("You're in")
    expect(rows[0]!.find('button').exists()).toBe(false)
    expect(rows[1]!.find('[data-testid="public-shift-taken"]').exists()).toBe(false)
    expect(rows[1]!.find('button').exists()).toBe(true)

    const done = mountList(shifts, true, new Set(['shift-1']))
    expect(done.findAll('[data-testid="public-shift-taken"]')).toHaveLength(1)
    expect(done.find('button').exists()).toBe(false)
  })
})
