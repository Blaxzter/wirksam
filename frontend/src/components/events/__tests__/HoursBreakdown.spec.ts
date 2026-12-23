// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import HoursBreakdown from '@/components/events/HoursBreakdown.vue'

import type { VolunteerHoursDetail } from '@/client/types.gen'
import i18n from '@/locales/i18n'

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { time_format: 'h24' } }) }))

const shift = (title: string) => ({
  booking_id: title,
  shift_id: 's1',
  task_name: 'Stage crew',
  title,
  date: '2026-07-18',
  start_time: '18:00:00',
  end_time: '20:00:00',
  minutes: 120,
  completed: true,
})

const names = (...titles: string[]) =>
  mount(HoursBreakdown, {
    props: {
      detail: { shifts: titles.map(shift), work_logs: [] } as unknown as VolunteerHoursDetail,
    },
    global: { plugins: [i18n] },
  })
    .findAll('[data-testid="hours-shift-list"] li')
    .map((li) => li.findAll('p').map((p) => p.text()))

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('HoursBreakdown', () => {
  it('names a shift by its task, with the times only on the line below', () => {
    const [[name, when]] = names('Stage crew 18:00-20:00') as [[string, string]]
    expect(name).toBe('Stage crew')
    expect(when).toContain('18:00 – 20:00')
  })

  it("keeps a title of the organiser's own", () => {
    expect(names('Load out')[0]![0]).toBe('Stage crew · Load out')
  })
})
