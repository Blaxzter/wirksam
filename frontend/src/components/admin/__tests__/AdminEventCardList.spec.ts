// @vitest-environment jsdom
import { RouterLinkStub, flushPromises, mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import AdminEventCardList from '@/components/admin/AdminEventCardList.vue'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { time_format: 'h24' } }) }))

/** The event list on a phone: the name opens an event, the rest is in its menu. */

const EVENT = {
  id: 'e1',
  name: 'Summer festival',
  start_date: '2027-07-01',
  end_date: '2027-07-03',
  status: 'published',
  visibility: 'public',
  my_role: 'owner',
  can_manage: true,
  member_count: 12,
} as unknown as EventRead

function mountCards(props: Partial<InstanceType<typeof AdminEventCardList>['$props']> = {}) {
  return mount(AdminEventCardList, {
    props: { events: [EVENT], label: 'Events', selectedEventId: null, ...props },
    attachTo: document.body,
    global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } },
  })
}

const item = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)

async function openMenu(w: ReturnType<typeof mountCards>) {
  await w.get('[data-testid="btn-event-menu"]').trigger('keydown', { key: 'Enter' })
  await flushPromises()
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('AdminEventCardList', () => {
  it('shows the event and leads to its admin area', () => {
    const card = mountCards({ selectedEventId: 'e1' }).get('[data-testid="admin-event-card"]')
    expect(card.text()).toContain('12')
    // As in the table and on the printed sheets.
    expect(card.text()).toMatch(/Jul 1, 2027\s+– Jul 3, 2027/)
    expect(card.find('[data-testid="badge-current-event"]').exists()).toBe(true)
    expect(card.findComponent(RouterLinkStub).props('to')).toEqual({
      name: 'manage-overview',
      params: { eventId: 'e1' },
    })
  })

  it('only shows the event to somebody who just helps there', () => {
    const helping = { ...EVENT, my_role: 'member', can_manage: false } as EventRead
    const card = mountCards({ events: [helping] }).get('[data-testid="admin-event-card"]')
    expect(card.find('[data-testid="btn-event-menu"]').exists()).toBe(false)
    expect(card.findComponent(RouterLinkStub).props('to')).toEqual({
      name: 'event-settings',
      params: { eventId: 'e1' },
    })
  })

  it('names the day of a one-day event once', () => {
    const day = { ...EVENT, end_date: EVENT.start_date }
    const text = mountCards({ events: [day] })
      .get('[data-testid="admin-event-card"]')
      .text()
    expect(text.match(/Jul 1, 2027/g)).toHaveLength(1)
  })

  it('names the menu after its event and hands over what is chosen', async () => {
    const w = mountCards()
    expect(w.get('[data-testid="btn-event-menu"]').attributes('aria-label')).toContain(
      'Summer festival',
    )
    await openMenu(w)
    item('btn-clone-event-row')!.click()
    await flushPromises()
    expect(w.emitted('clone')).toEqual([[EVENT]])
  })

  it('leaves the home screen to the platform’s own list', async () => {
    const w = mountCards({ events: [{ ...EVENT, is_featured: true }] })
    expect(w.text()).not.toContain(i18n.global.t('duties.events.featured.badge'))
    await openMenu(w)
    expect(item('btn-edit-event')!.textContent).toContain('Manage')
    expect(item('btn-toggle-featured')).toBeNull()
  })
})
