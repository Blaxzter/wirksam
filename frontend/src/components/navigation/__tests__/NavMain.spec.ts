// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { h } from 'vue'

import { Lock, ShieldCheck } from '@lucide/vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { SidebarProvider } from '@/components/ui/sidebar'

import NavMain, { type NavItem, type NavSubItem } from '@/components/navigation/NavMain.vue'

import i18n from '@/locales/i18n'

/**
 * The badges on an event's task links. A badge's tooltip only opens on hover,
 * so whatever the icon means has to reach a screen reader some other way:
 * "3" next to a shield says nothing about being in charge.
 */

// An open tooltip measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const page = { template: '<div />' }

async function mountNav(tasks: NavSubItem[], { collapsed = false } = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'home', path: '/', component: page },
      { name: 'tasks', path: '/tasks', component: page },
      { name: 'task-detail', path: '/tasks/:taskId', component: page },
    ],
  })
  await router.push('/')
  await router.isReady()
  const items: NavItem[] = [
    { title: 'Sommerfest', routeName: 'tasks', defaultOpen: true, items: tasks },
  ]
  return mount(
    {
      render: () =>
        h(SidebarProvider, { defaultOpen: !collapsed }, () =>
          h(NavMain, { open: !collapsed, items }),
        ),
    },
    { global: { plugins: [i18n, router] } },
  )
}

const task = (id: string, badge: NavSubItem['badge']): NavSubItem => ({
  title: id,
  routeName: 'task-detail',
  routeParams: { taskId: id },
  badge,
})

/** The link's text as a screen reader gets it: everything not aria-hidden. */
function spoken(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node instanceof Element && node.getAttribute('aria-hidden') === 'true') return ''
  return Array.from(node.childNodes).map(spoken).join(' ')
}

function spokenLink(w: Awaited<ReturnType<typeof mountNav>>, taskId: string): string {
  const link = w.find(`a[href="/tasks/${taskId}"]`)
  expect(link.exists()).toBe(true)
  return spoken(link.element).replace(/\s+/g, ' ').trim()
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('NavMain: task badges', () => {
  it('reads the label in place of a count beside an icon', async () => {
    const w = await mountNav([
      task('cafe', {
        text: '3',
        icon: ShieldCheck,
        tooltip: "You're in charge · 3 open shifts",
        label: "You're in charge · 3 open shifts",
      }),
    ])

    expect(w.find('a[href="/tasks/cafe"]').text()).toContain('3')
    expect(spokenLink(w, 'cafe')).toBe("cafe You're in charge · 3 open shifts")
  })

  it('reads the label in place of a status beside an icon', async () => {
    const w = await mountNav([
      task('setup', {
        text: 'Draft',
        icon: ShieldCheck,
        tooltip: "You're in charge",
        label: "Draft · You're in charge",
      }),
    ])

    expect(spokenLink(w, 'setup')).toBe("setup Draft · You're in charge")
  })

  it('reads the tooltip when the badge is only an icon', async () => {
    const w = await mountNav([
      task('bar', { text: '', icon: Lock, tooltip: 'Only for the Bar team' }),
    ])

    expect(spokenLink(w, 'bar')).toBe('bar Only for the Bar team')
  })

  it('reads the text alone when there is no label', async () => {
    const w = await mountNav([
      task('stage', { text: '2', tooltip: '2 open shifts', variant: 'outline' }),
    ])

    expect(spokenLink(w, 'stage')).toBe('stage 2')
  })
})

describe('NavMain: group label', () => {
  async function mountGroup(labels: {
    groupLabelKey?: string
    groupLabel?: string
    noLabel?: boolean
  }) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { name: 'home', path: '/', component: page },
        { name: 'tasks', path: '/tasks', component: page },
        { name: 'task-detail', path: '/tasks/:taskId', component: page },
      ],
    })
    await router.push('/')
    await router.isReady()
    // A group with sub-items; its tooltip asks the sidebar whether it is collapsed.
    const items: NavItem[] = [
      {
        title: 'Sommerfest',
        routeName: 'tasks',
        defaultOpen: true,
        items: [task('stage', undefined)],
      },
    ]
    return mount(
      {
        render: () => h(SidebarProvider, () => h(NavMain, { open: true, items, ...labels })),
      },
      { global: { plugins: [i18n, router] } },
    )
  }

  // Without a name of its own the group is that of the selected event, and
  // there is none.
  it('says that no event is open when no label is given', async () => {
    const w = await mountGroup({ groupLabel: '' })

    expect(w.find('[data-sidebar$="-label"]').text()).toBe('No event selected')
  })

  it('heads the group with the label it is given', async () => {
    const w = await mountGroup({ groupLabelKey: 'navigation.sidebar.items.management.label' })

    expect(w.find('[data-sidebar$="-label"]').text()).toBe('Organise')
  })

  it('heads the group with a name, such as the event', async () => {
    const w = await mountGroup({ groupLabel: 'Sommerfest' })
    expect(w.find('[data-sidebar$="-label"]').text()).toBe('Sommerfest')
  })

  it('has no heading where the menu is a single group', async () => {
    const w = await mountGroup({ noLabel: true })
    expect(w.find('[data-sidebar$="-label"]').exists()).toBe(false)
  })
})

describe('NavMain: an entry without sub-items', () => {
  async function mountEntries(path: string, entries: Partial<NavItem>[]) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { name: 'home', path: '/', component: page },
        { name: 'manage-overview', path: '/manage/:eventId', component: page },
      ],
    })
    await router.push(path)
    await router.isReady()
    const items = entries.map((entry) => ({ title: 'Entry', ...entry }))
    return mount(
      { render: () => h(SidebarProvider, () => h(NavMain, { open: true, items })) },
      { global: { plugins: [i18n, router] } },
    )
  }
  const area = {
    routeName: 'manage-overview',
    to: { name: 'manage-overview', params: { eventId: 'e1' } },
  }

  it('leads where it says, beyond the route’s name', async () => {
    const w = await mountEntries('/', [area])
    const link = w.get('[data-testid="sidebar-link-manage-overview"]')
    expect(link.attributes('href')).toBe('/manage/e1')
    expect(link.attributes('aria-current')).toBeUndefined()
  })

  it('is the current page by its route, unless told otherwise', async () => {
    const current = async (isActive?: boolean) => {
      const w = await mountEntries('/manage/e1', [{ ...area, isActive }])
      const link = w.get('[data-testid="sidebar-link-manage-overview"]')
      expect(link.attributes('data-active')).toBe(String(isActive ?? true))
      return link.attributes('aria-current')
    }
    expect(await current()).toBe('page')
    expect(await current(true)).toBe('page')
    expect(await current(false)).toBeUndefined()
  })

  it('shows what waits, with words for a screen reader, and nothing at 0', async () => {
    const badge = { badge: 2, badgeLabel: '2 requests waiting' }
    const w = await mountEntries('/', [{ ...area, ...badge }])
    const count = w.get('[data-testid="sidebar-badge-manage-overview"]')
    expect(spoken(count.element).replace(/\s+/g, ' ').trim()).toBe('2 requests waiting')
    const none = await mountEntries('/', [{ ...area, badge: 0 }])
    expect(none.find('[data-testid="sidebar-badge-manage-overview"]').exists()).toBe(false)
  })
})

describe('NavMain: the icon-only sidebar', () => {
  // Collapsed to icons, every other entry names itself in a tooltip
  // (SidebarMenuButton's); one with sub-items has to do the same.
  async function tooltipOfTasks(collapsed: boolean) {
    const w = await mountNav([task('stage', undefined)], { collapsed })
    await w.find('[data-testid="sidebar-link-tasks"]').trigger('focus')
    await flushPromises()
    const content = document.body.querySelector('[data-slot="tooltip-content"]')
    const result = { text: content?.textContent ?? '', hidden: content?.hasAttribute('hidden') }
    w.unmount()
    return result
  }

  it('names an entry with sub-items when collapsed', async () => {
    const tip = await tooltipOfTasks(true)
    expect(tip.text).toContain('Sommerfest')
    expect(tip.hidden).toBe(false)
  })

  it('keeps that tooltip hidden while the names are on show', async () => {
    const tip = await tooltipOfTasks(false)
    expect(tip.hidden).toBe(true)
  })
})
