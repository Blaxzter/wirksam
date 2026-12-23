// @vitest-environment jsdom
import { RouterLinkStub, mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it } from 'vitest'

import EmptyPlanCard from '@/components/dashboard/EmptyPlanCard.vue'

import i18n from '@/locales/i18n'

/** An event without a published task: who sees which next step. */

function mountCard(props: { canManage: boolean; draftCount: number }) {
  return mount(EmptyPlanCard, {
    props: { eventId: 'e1', ...props },
    global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } },
  })
}

const links = (w: ReturnType<typeof mountCard>) =>
  w.findAllComponents(RouterLinkStub).map((link) => link.props('to'))

const people = { name: 'event-settings', params: { eventId: 'e1' }, query: { tab: 'people' } }

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('EmptyPlanCard', () => {
  it('leads an organiser to the first task and to the invitations', () => {
    const w = mountCard({ canManage: true, draftCount: 0 })
    expect(w.get('h2').text()).toBe('Your plan is still empty')
    expect(links(w)).toEqual([{ name: 'task-create' }, people])
  })

  it('leads to the drafts once there are some', () => {
    const w = mountCard({ canManage: true, draftCount: 2 })
    expect(w.get('h2').text()).toBe('Nothing is published yet')
    expect(links(w)).toEqual([{ name: 'tasks' }, people])
  })

  it('offers a helper nothing they cannot do', () => {
    const w = mountCard({ canManage: false, draftCount: 0 })
    expect(w.get('h2').text()).toBe('The plan is still empty')
    expect(links(w)).toEqual([])
  })
})
