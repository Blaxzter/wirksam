// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import NotificationSetupStep from '@/components/select-event/NotificationSetupStep.vue'

import i18n from '@/locales/i18n'

vi.mock('@/stores/notification', () => ({
  useNotificationStore: () => ({
    globalChannelSettings: { notify_email: true, notify_push: false, notify_telegram: false },
    fetchGlobalChannelSettings: vi.fn(),
    fetchTelegramBinding: vi.fn(),
    fetchTelegramConfig: vi.fn(),
    updateGlobalChannelSettings: vi.fn(),
  }),
}))

const mountStep = (phoneNumber: string) =>
  mount(NotificationSetupStep, {
    attachTo: document.body,
    props: { phoneNumber, savingPhone: false },
    global: {
      plugins: [i18n],
      stubs: { PushChannelCard: true, TelegramChannelCard: true },
    },
  })

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('NotificationSetupStep', () => {
  it('names the email switch', () => {
    const w = mountStep('')
    expect(w.get('[role="switch"]').attributes('aria-label')).toBe(
      i18n.global.t('notifications.email.title'),
    )
    w.unmount()
  })

  it.each(['', '+49 151 23456789', '0151/234567', '(030) 123-456', '030.123456'])(
    'finishes with "%s"',
    async (phone) => {
      const w = mountStep(phone)
      await w.get('[data-testid="btn-finish-onboarding"]').trigger('click')
      expect(w.emitted('finish')).toHaveLength(1)
      w.unmount()
    },
  )

  it.each(['abc', '12345', 'call 0151 234567'])('stops at "%s" and says why', async (phone) => {
    const w = mountStep(phone)
    expect(w.find('[data-testid="phone-error"]').exists()).toBe(false)
    await w.get('[data-testid="btn-finish-onboarding"]').trigger('click')
    await flushPromises()
    expect(w.emitted('finish')).toBeUndefined()
    const input = w.get('[data-testid="input-phone"]')
    expect(input.attributes('aria-describedby')).toBe(
      w.get('[data-testid="phone-error"]').attributes('id'),
    )
    expect(document.activeElement).toBe(input.element)
    w.unmount()
  })
})
