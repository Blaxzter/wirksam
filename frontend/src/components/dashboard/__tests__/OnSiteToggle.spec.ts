// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import OnSiteToggle from '@/components/dashboard/OnSiteToggle.vue'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * "I'm on site and have time" on the dashboard: only while the event runs,
 * set for a chosen while, and switched off again.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const NOW = new Date('2026-06-11T10:00:00Z')

function event(over: Partial<EventRead> = {}): EventRead {
  return {
    id: 'e1',
    name: 'Sommerfest',
    start_date: '2026-06-10',
    end_date: '2026-06-12',
    timezone: 'Europe/Berlin',
    created_at: '2026-01-01T00:00:00',
    updated_at: '2026-01-01T00:00:00',
    ...over,
  } as EventRead
}

async function mountToggle(e: EventRead = event()) {
  const wrapper = mount(OnSiteToggle, {
    attachTo: document.body,
    props: { event: e, now: NOW },
    global: { plugins: [i18n] },
  })
  await flushPromises()
  return wrapper
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'en'
  api.get.mockReset()
  api.put.mockReset()
  api.delete.mockReset()
  api.get.mockResolvedValue({ data: { on_site_until: null } })
  api.delete.mockResolvedValue({ data: null })
})

describe('OnSiteToggle', () => {
  it('is not shown on a day the event does not run', async () => {
    const wrapper = await mountToggle(event({ start_date: '2026-07-01', end_date: '2026-07-02' }))
    expect(api.get).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="dashboard-on-site"]').exists()).toBe(false)
  })

  it('is not shown to someone who is not a member', async () => {
    api.get.mockRejectedValue(new Error('404'))
    const wrapper = await mountToggle()
    expect(wrapper.find('[data-testid="dashboard-on-site"]').exists()).toBe(false)
  })

  it('offers how long, and says until when once set', async () => {
    api.put.mockResolvedValue({ data: { on_site_until: '2026-06-11T12:00:00' } })
    const wrapper = await mountToggle()
    expect(wrapper.text()).toContain('On site and have time?')
    await wrapper.get('[data-testid="btn-on-site-120"]').trigger('click')
    await flushPromises()
    expect(api.put).toHaveBeenCalledWith({
      url: '/events/e1/on-site/me',
      body: { minutes: 120 },
    })
    expect(wrapper.text()).toContain('You are on site until')
    expect(wrapper.find('[data-testid="btn-on-site-clear"]').exists()).toBe(true)
  })

  it('switches off again', async () => {
    api.get.mockResolvedValue({ data: { on_site_until: '2026-06-11T12:00:00' } })
    const wrapper = await mountToggle()
    await wrapper.get('[data-testid="btn-on-site-clear"]').trigger('click')
    await flushPromises()
    expect(api.delete).toHaveBeenCalledWith({ url: '/events/e1/on-site/me' })
    expect(wrapper.find('[data-testid="btn-on-site-60"]').exists()).toBe(true)
  })

  it('keeps keyboard focus on the card when its buttons change', async () => {
    api.put.mockResolvedValue({ data: { on_site_until: '2026-06-11T12:00:00' } })
    const wrapper = await mountToggle()
    const press = async (id: string) => {
      const button = wrapper.get<HTMLElement>(`[data-testid="${id}"]`)
      button.element.focus()
      await button.trigger('click')
      await flushPromises()
      return document.activeElement?.getAttribute('data-testid')
    }
    expect(await press('btn-on-site-120')).toBe('btn-on-site-clear')
    expect(await press('btn-on-site-clear')).toBe('btn-on-site-60')
  })
})
