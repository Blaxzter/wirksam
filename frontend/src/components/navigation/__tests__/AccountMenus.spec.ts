// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { type Component, h, reactive } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SidebarProvider } from '@/components/ui/sidebar'

import MobileUserMenu from '@/components/navigation/MobileUserMenu.vue'
import NavUser from '@/components/navigation/NavUser.vue'

import i18n from '@/locales/i18n'

import { visit } from './area-routes'

/**
 * The account menu is the superadmin's one way to the platform, on desktop and
 * phone. Nobody else sees a trace of it.
 */

const auth = reactive({
  profile: { id: 'u1', is_sandbox: false },
  user: { name: 'Petra Lindner', email: 'petra@example.com' },
  isAuthenticated: true,
  isAdmin: false,
  managedEventIds: ['e1'],
  selectedEvent: null,
  logout: vi.fn(),
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
const badge = reactive({ pending: 0, loaded: false, refresh: vi.fn() })
vi.mock('@/stores/adminBadge', () => ({ useAdminBadgeStore: () => badge }))
vi.mock('@/composables/useAvatarUrl', async () => {
  const { ref } = await import('vue')
  return { useAvatarUrl: () => ref(null) }
})

// An open menu measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const MENUS = [
  { name: 'NavUser', component: NavUser, prefix: 'nav-user', trigger: 'nav-user-menu' },
  {
    name: 'MobileUserMenu',
    component: MobileUserMenu,
    prefix: 'mobile-user',
    trigger: 'mobile-user-menu',
  },
]

/** The menu, opened; its content is in a portal, outside the wrapper. */
async function openMenu(component: Component, trigger: string, paths: string[]) {
  const router = await visit(...paths)
  const w = mount(
    { render: () => h(SidebarProvider, () => h(component)) },
    { attachTo: document.body, global: { plugins: [i18n, router] } },
  )
  const button = w.get(`[data-testid="${trigger}"]`)
  await button.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  const find = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  return { router, button, find }
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  i18n.global.locale.value = 'en'
  sessionStorage.clear()
  setActivePinia(createPinia())
  auth.isAdmin = false
  auth.profile = { id: 'u1', is_sandbox: false }
  Object.assign(badge, { pending: 0, loaded: false })
  badge.refresh.mockReset()
})

describe.each(MENUS)('$name', ({ component, prefix, trigger }) => {
  async function openAt(...paths: string[]) {
    const { router, button, find } = await openMenu(component, trigger, paths)
    return { router, button, find, item: (id: string) => find(`${prefix}-${id}`) }
  }
  /** What a link says on screen, without the words for a screen reader. */
  const shown = (link: HTMLElement | null) =>
    [...(link?.childNodes ?? [])]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent?.trim())
      .join('')

  it('leads the superadmin to the platform, with the registrations waiting', async () => {
    auth.isAdmin = true
    badge.pending = 3
    const { button, item } = await openAt('/app/home')
    const link = item('platform')
    expect(link?.getAttribute('href')).toBe('/app/admin')
    expect(shown(link)).toBe('Manage platform')
    expect(link?.querySelector('.sr-only')?.textContent).toBe('3 registrations waiting')
    expect(item('area-back')).toBeNull()
    // Directly under the name, before everything that is about the account.
    expect(document.body.querySelector('[role="menuitem"]')).toBe(link)
    expect(button.get('[data-testid="platform-pending-dot"]').text()).toBe(
      '3 registrations waiting',
    )
  })

  it('has no dot and no number while nothing waits', async () => {
    auth.isAdmin = true
    const { find, item } = await openAt('/app/home')
    expect(find('platform-pending-dot')).toBeNull()
    expect(item('platform')?.textContent?.trim()).toBe('Manage platform')
  })

  it('keeps the way to the platform in an event’s area', async () => {
    auth.isAdmin = true
    const { item } = await openAt('/app/manage/e1')
    expect(item('platform')).not.toBeNull()
    expect(item('area-back')).toBeNull()
  })

  it('leads back out on the platform, where the menu has the number', async () => {
    auth.isAdmin = true
    badge.pending = 3
    const { find, item } = await openAt('/app/tasks', '/app/admin')
    expect(item('platform')).toBeNull()
    expect(item('area-back')?.getAttribute('href')).toBe('/app/tasks')
    expect(shown(item('area-back'))).toBe('Back to the app')
    expect(find('platform-pending-dot')).toBeNull()
  })

  it.each(['/app/home', '/app/manage/e1'])(
    'shows nobody else a trace of it on %s, and asks for no number',
    async (path) => {
      badge.pending = 3
      const { find, item } = await openAt(path)
      expect(item('settings')).not.toBeNull()
      expect(item('platform')).toBeNull()
      expect(item('area-back')).toBeNull()
      expect(find('platform-pending-dot')).toBeNull()
      expect(badge.refresh).not.toHaveBeenCalled()
    },
  )

  it('asks for the number on arrival and on every platform page', async () => {
    auth.isAdmin = true
    const { router } = await openAt('/app/home')
    expect(badge.refresh).toHaveBeenCalledTimes(1)
    badge.loaded = true
    await flushPromises()
    await router.push('/app/admin/users')
    await flushPromises()
    expect(badge.refresh).toHaveBeenCalledTimes(2)
    await router.push('/app/manage/e1')
    await flushPromises()
    expect(badge.refresh).toHaveBeenCalledTimes(2)
  })

  it('has real links for what leads somewhere, and the keyboard follows them', async () => {
    const { router, item } = await openAt('/app/home')
    const settings = item('settings')!
    expect(settings.getAttribute('href')).toBe('/app/settings')
    expect(settings.getAttribute('role')).toBe('menuitem')
    expect(item('notifications')?.getAttribute('href')).toBe(
      router.resolve({ name: 'notification-preferences' }).href,
    )
    settings.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('settings')
  })
})

describe('NavUser: changing the event', () => {
  const offered = async (path: string) =>
    (await openMenu(NavUser, 'nav-user-menu', [path])).find('nav-user-change-event') !== null

  it('is offered in the app', async () => {
    expect(await offered('/app/home')).toBe(true)
  })

  it.each(['/app/manage/e1', '/app/admin'])(
    'is not on %s: an area is about what its address says',
    async (path) => {
      auth.isAdmin = true
      expect(await offered(path)).toBe(false)
    },
  )

  it('is not for a demo guest', async () => {
    auth.profile = { id: 'u1', is_sandbox: true }
    expect(await offered('/app/home')).toBe(false)
  })
})
