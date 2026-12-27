// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { describe, expect, it, vi } from 'vitest'

import AdminEventRow from '@/components/admin/AdminEventRow.vue'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { time_format: 'h24' } }) }))

/** "My events" also lists events one only helps in: those can be looked at, not run. */

const EVENT = {
  id: 'e1',
  name: 'Summer festival',
  start_date: '2027-07-01',
  end_date: '2027-07-03',
  status: 'published',
  visibility: 'public',
  member_count: 12,
} as unknown as EventRead

function buttons(can_manage: boolean) {
  const event = { ...EVENT, can_manage } as EventRead
  const w = mount(AdminEventRow, { props: { event, selectedEventId: null }, global: { plugins: [i18n] } })
  const ids = w
    .findAll('button')
    .map((button) => button.attributes('data-testid'))
    .filter((id) => id?.startsWith('btn-'))
  return { w, ids, event }
}

describe('AdminEventRow', () => {
  it('has everything for an event one organises', () => {
    expect(buttons(true).ids).toEqual(['btn-edit-event', 'btn-clone-event-row', 'btn-delete-event'])
  })

  it('only shows an event one helps in', async () => {
    const { w, ids, event } = buttons(false)
    expect(ids).toEqual(['btn-show-event'])
    const show = w.get('[data-testid="btn-show-event"]')
    expect(show.attributes('aria-label')).toBe('View details of Summer festival')
    await show.trigger('click')
    expect(w.emitted('edit')).toEqual([[event]])
  })
})
