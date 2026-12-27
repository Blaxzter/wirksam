// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterView, createMemoryHistory, createRouter } from 'vue-router'

import { useAreaStore } from '@/stores/area'

import PostAuthLayout from '@/layout/PostAuthLayout.vue'
import i18n from '@/locales/i18n'

/**
 * One layout for the three levels: the menus and the colours change with
 * `meta.area`, and a keyboard user who crosses over is not left on nothing.
 */

const auth = reactive({
  profile: { id: 'u1' },
  selectedEvent: { id: 'e1', primary_color: 'red' },
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/composables/useChangelogStatus', () => ({
  useChangelogStatus: () => ({
    hasNewVersions: { value: false },
    newVersionCount: { value: 0 },
    latestVersion: { value: '' },
    latestTitle: { value: '' },
    markAsSeen: vi.fn(),
    startTracking: vi.fn(),
    loadTitles: vi.fn(),
  }),
}))

/** A menu with one link, so that there is something for the focus to be lost from. */
function menu(id: string) {
  return () => h('nav', { 'data-testid': id }, [h('a', { href: '#' }, id)])
}
vi.mock('@/components/layout/postauth/PostAuthHeader.vue', () => ({
  default: { render: () => null },
}))
vi.mock('@/components/navigation/AppSidebar.vue', () => ({ default: { render: menu('app') } }))
vi.mock('@/components/navigation/AreaSidebar.vue', () => ({ default: { render: menu('area') } }))
vi.mock('@/components/navigation/MobileBottomNav.vue', () => ({
  default: { render: menu('app-bottom') },
}))
vi.mock('@/components/navigation/AreaBottomNav.vue', () => ({
  default: { render: menu('area-bottom') },
}))

const Page = defineComponent({ render: () => h('h1', { 'data-testid': 'page-heading' }, 'Page') })
const Bare = defineComponent({ render: () => h('p', 'Loading') })

async function open(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/app',
        name: 'postauth-layout',
        component: PostAuthLayout,
        children: [
          { path: 'home', name: 'home', component: Page },
          { path: 'tasks', name: 'tasks', component: Page },
          { path: 'manage/:eventId', component: Page, meta: { area: 'event' } },
          { path: 'admin', component: Page, meta: { area: 'platform' } },
          { path: 'admin/map', component: Page, meta: { area: 'platform', fullHeight: true } },
          { path: 'admin/slow', component: Bare, meta: { area: 'platform' } },
        ],
      },
    ],
  })
  await router.push(path)
  const wrapper = mount(
    { render: () => h(RouterView) },
    { attachTo: document.body, global: { plugins: [i18n, router] } },
  )
  await flushPromises()
  const link = (id: string) => wrapper.get<HTMLElement>(`[data-testid="${id}"] a`).element
  const menus = () => wrapper.findAll('nav').map((nav) => nav.attributes('data-testid'))
  /** Navigation, render, and the frame the layout waits for. */
  const go = async (to: string) => {
    await router.push(to)
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return { wrapper, go, link, menus }
}

const colour = () => document.documentElement.dataset.eventPrimary

beforeEach(() => {
  sessionStorage.clear()
  setActivePinia(createPinia())
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
})

let mounted: Awaited<ReturnType<typeof open>> | null = null
afterEach(() => {
  mounted?.wrapper.unmount()
  mounted = null
})

describe('PostAuthLayout', () => {
  it("shows each level's own menus", async () => {
    mounted = await open('/app/home')
    expect(mounted.menus()).toEqual(['app', 'app-bottom'])
    await mounted.go('/app/manage/e1')
    expect(mounted.menus()).toEqual(['area', 'area-bottom'])
    await mounted.go('/app/admin')
    expect(mounted.menus()).toEqual(['area', 'area-bottom'])
    await mounted.go('/app/home')
    expect(mounted.menus()).toEqual(['app', 'app-bottom'])
  })

  it('wears the colours of the managed event in its area, and none on the platform', async () => {
    mounted = await open('/app/home')
    expect(colour()).toBe('red')

    await mounted.go('/app/manage/e2')
    expect(colour()).toBeUndefined()
    useAreaStore().publish({
      eventId: 'e2',
      event: { id: 'e2', primary_color: 'blue' } as never,
      waiting: 0,
      usesVouchers: false,
    })
    await flushPromises()
    expect(colour()).toBe('blue')

    await mounted.go('/app/admin')
    expect(colour()).toBeUndefined()
    await mounted.go('/app/home')
    expect(colour()).toBe('red')
  })

  it('keeps the pages of an area clear of its coloured bar', async () => {
    mounted = await open('/app/home')
    const content = () => mounted!.wrapper.get('#main-content').classes()
    expect(content()).toContain('pt-0')
    await mounted.go('/app/manage/e1')
    expect(content()).toEqual(expect.arrayContaining(['pt-4', 'md:pt-6']))
    expect(content()).not.toContain('pt-0')
    // Full-height pages fill the space right under the bar.
    await mounted.go('/app/admin/map')
    expect(content()).toEqual(expect.arrayContaining(['pt-0', 'min-h-0', 'flex-col']))
  })

  it('remembers every page, the first one included', async () => {
    mounted = await open('/app/tasks')
    await mounted.go('/app/admin')
    expect(useAreaStore().backTo).toEqual({ kind: 'app', to: '/app/tasks' })
  })

  it('puts the focus on the heading when a change of level took the link away', async () => {
    mounted = await open('/app/home')
    expect(document.activeElement).toBe(document.body)

    mounted.link('app').focus()
    await mounted.go('/app/admin')
    expect(document.activeElement?.textContent).toBe('Page')
  })

  it('puts it on the content while the page has no heading yet', async () => {
    mounted = await open('/app/home')
    mounted.link('app').focus()
    await mounted.go('/app/admin/slow')
    expect(document.activeElement?.id).toBe('main-content')
  })

  it("does so between two events' areas, too", async () => {
    mounted = await open('/app/manage/e1')
    const link = document.createElement('a')
    link.href = '#'
    mounted.wrapper.get('#main-content').element.append(link)
    link.focus()
    expect(document.activeElement).toBe(link)
    link.remove()
    await mounted.go('/app/manage/e2')
    expect(document.activeElement?.textContent).toBe('Page')
  })

  it('leaves the focus on a menu that stays', async () => {
    mounted = await open('/app/admin')
    mounted.link('area').focus()
    await mounted.go('/app/admin/slow')
    expect(document.activeElement).toBe(mounted.link('area'))
  })
})
