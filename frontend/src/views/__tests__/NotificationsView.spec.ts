// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import i18n from '@/locales/i18n'
import NotificationsView from '@/views/NotificationsView.vue'

/** Going through the inbox by keyboard: focus never drops back to the page's start. */

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
  getAuthToken: vi.fn(),
}))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  RouterLink: { props: ['to'], template: '<a href="#"><slot /></a>' },
}))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

enableAutoUnmount(afterEach)

const passthrough = { template: '<div><slot /></div>' }
const notice = (id: string) => ({
  id,
  notification_type_code: 'team.join_declined',
  classification: 'change',
  title: id,
  body: '',
  data: null,
  is_read: false,
  created_at: new Date().toISOString(),
})

async function inbox(ids: string[]) {
  api.get.mockResolvedValue({
    data: { items: ids.map(notice), total: ids.length, unread_count: ids.length },
  })
  const w = mount(NotificationsView, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: { HintTooltip: passthrough, ScrollRow: passthrough, StickyPageBar: passthrough },
    },
  })
  await flushPromises()
  const press = async (testId: string, at = 0) => {
    const button = w.findAll<HTMLElement>(`[data-testid="${testId}"]`)[at]!
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    return document.activeElement?.id || document.activeElement?.getAttribute('data-testid')
  }
  return { w, press }
}

beforeEach(() => {
  setActivePinia(createPinia())
  api.delete.mockResolvedValue(undefined)
  api.post.mockResolvedValue({})
  api.patch.mockImplementation(async ({ url }: { url: string }) => ({
    data: { ...notice(url.split('/')[2]!), is_read: true },
  }))
})

describe('NotificationsView', () => {
  it('goes to the notice that took the place of a dismissed one, then to the title', async () => {
    const { w, press } = await inbox(['a', 'b', 'c'])
    expect(await press('btn-notification-dismiss', 1)).toBe('inbox-notice-c')
    expect(await press('btn-notification-dismiss', 1)).toBe('inbox-notice-a')
    expect(await press('btn-notification-dismiss')).toBe('page-heading')
    expect(w.find('[data-testid="btn-notifications-read-all"]').exists()).toBe(false)
  })

  it('stays at a notice that was marked read', async () => {
    const { press } = await inbox(['a', 'b'])
    expect(await press('btn-notification-read', 1)).toBe('inbox-notice-b')
  })

  it('goes to the title after "Mark all read"', async () => {
    const { press } = await inbox(['a', 'b'])
    expect(await press('btn-notifications-read-all')).toBe('page-heading')
  })
})
