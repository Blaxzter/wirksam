// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { describe, expect, it } from 'vitest'

import type { NotificationType } from '@/stores/notification'

import PerTypePreferencesSection from '@/components/notifications/PerTypePreferencesSection.vue'

import i18n from '@/locales/i18n'

const type = { id: 'n1', code: 'booking.confirmed', name: 'Confirmed' } as NotificationType

const section = (channels: string[], channelsOff: string[] = []) =>
  mount(PerTypePreferencesSection, {
    props: {
      groupedTypes: { booking: [type] },
      preferences: new Map([['n1', { email: true, push: false, telegram: false }]]),
      channels,
      channelsOff,
    },
    global: { plugins: [i18n] },
  })

describe('PerTypePreferencesSection', () => {
  it('has a switch only for the channels on offer, named after both', () => {
    const switches = section(['email', 'push']).findAll('[role="switch"]')
    const names = switches.map((s) => s.attributes('aria-label'))
    expect(names).toHaveLength(2)
    expect(new Set(names).size).toBe(2)
    for (const name of names) {
      expect(name).toContain(i18n.global.t('notifications.types.booking.confirmed.name'))
    }
  })

  it('locks a channel that is off as a whole', () => {
    const w = section(['email', 'push'], ['push'])
    const at = (channel: string) =>
      w.get(`[data-testid="preference-booking.confirmed-${channel}"]`).attributes()
    expect(at('email')).not.toHaveProperty('disabled')
    expect(at('push')).toHaveProperty('disabled')
  })
})
