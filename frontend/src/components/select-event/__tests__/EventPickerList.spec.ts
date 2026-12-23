// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it } from 'vitest'

import EventPickerList from '@/components/select-event/EventPickerList.vue'

import i18n from '@/locales/i18n'

const mountList = (props: Record<string, unknown> = {}) =>
  mount(EventPickerList, {
    global: { plugins: [i18n], stubs: { SelectableEventCard: true } },
    props: {
      events: [],
      discoverEvents: [],
      featuredEvents: [],
      stats: {},
      loading: false,
      discoverLoading: false,
      pendingSelectionId: null,
      currentSelectedId: null,
      submitting: false,
      mode: 'onboarding',
      tab: 'mine',
      requestingId: null,
      ...props,
    } as InstanceType<typeof EventPickerList>['$props'],
  })

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('EventPickerList', () => {
  it.each(['mine', 'discover'])('tells an invited person what to do on an empty "%s"', (tab) => {
    const hint = mountList({ tab }).get('[data-testid="invited-hint"]')
    expect(hint.text()).toContain('Open the link from the message')
  })

  it('offers a new event as a real button', async () => {
    const w = mountList({ events: [{ id: 'a' }] })
    const create = w.get('[data-testid="select-event-create-card"]')
    expect(create.element.tagName).toBe('BUTTON')
    await create.trigger('click')
    expect(w.emitted('openCreate')).toHaveLength(1)
  })
})
