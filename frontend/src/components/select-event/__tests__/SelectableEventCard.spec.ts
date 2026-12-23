// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import SelectableEventCard from '@/components/select-event/SelectableEventCard.vue'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

const event = (over: Partial<EventRead> = {}) =>
  ({
    id: 'e1',
    name: 'Summer fair',
    start_date: '2027-05-14',
    end_date: '2027-05-16',
    status: 'published',
    visibility: 'public',
    member_count: 3,
    ...over,
  }) as EventRead

const mountCard = (props: Record<string, unknown> = {}) =>
  mount(SelectableEventCard, {
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: { event: event(), stats: undefined, isCurrent: false, isPending: false, ...props },
  })

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('SelectableEventCard', () => {
  it.each([
    [1, '1 shift still needs people'],
    [4, '4 shifts still need people'],
  ])('says how many shifts need people (%i)', (openShifts, text) => {
    const w = mountCard({ stats: { openShifts } })
    expect(w.get('[data-testid="event-open-shifts"]').text()).toBe(text)
    w.unmount()
  })

  it.each([[undefined], [{ openShifts: 0 }]])('leaves the line out for %o', (stats) => {
    const w = mountCard({ stats })
    expect(w.find('[data-testid="event-open-shifts"]').exists()).toBe(false)
    w.unmount()
  })

  it('is picked with Enter and with Space', async () => {
    const w = mountCard()
    await w.trigger('keydown', { key: 'Enter' })
    await w.trigger('keydown', { key: ' ' })
    expect(w.emitted('select')).toHaveLength(2)
    w.unmount()
  })

  it('does not take the keys from the join button inside it', () => {
    const w = mountCard({ variant: 'discover' })
    for (const key of ['Enter', ' ']) {
      const press = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      w.get('[data-testid="btn-request-join"]').element.dispatchEvent(press)
      expect(press.defaultPrevented).toBe(false)
    }
    w.unmount()
  })

  it('keeps focus on the card when the join button makes way for the badge', async () => {
    const w = mountCard({ variant: 'discover', requesting: true })
    await w.setProps({ event: event({ join_request_status: 'pending' }), requesting: false })
    await nextTick()
    expect(document.activeElement?.textContent?.trim()).toBe('Summer fair')
    w.unmount()
  })

  it('gives focus back to the button when the request failed', async () => {
    const w = mountCard({ variant: 'discover', requesting: true })
    await w.setProps({ requesting: false })
    await nextTick()
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('btn-request-join')
    w.unmount()
  })
})
