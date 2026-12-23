// @vitest-environment jsdom
import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'
import { h } from 'vue'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DropdownMenuItem } from '@/components/ui/dropdown-menu'

import SortMenu from '@/components/shared-lists/SortMenu.vue'

import i18n from '@/locales/i18n'

/**
 * The one button beside the search on a narrow screen: what to sort by, which
 * way, and the page's rare actions, which run once the menu has closed.
 */

const OPTIONS = [
  { value: 'status', label: 'Status' },
  { value: 'title', label: 'Heading' },
]

const mounted: VueWrapper[] = []

async function openMenu(slots: Record<string, unknown> = {}) {
  const w = mount(SortMenu, {
    props: { options: OPTIONS, sort: 'status', dir: 'asc' },
    slots: slots as never,
    attachTo: document.body,
    global: { plugins: [i18n] },
  }) as unknown as VueWrapper
  mounted.push(w)
  await w.get('[data-testid="sort-menu"]').trigger('keydown', { key: 'Enter' })
  await flushPromises()
  return w
}

const item = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
})

describe('SortMenu', () => {
  it('shows what the rows are sorted by, and sorts by another column', async () => {
    const w = await openMenu()
    expect(w.get('[data-testid="sort-menu"]').attributes('aria-label')).toBe('Sort')
    expect(item('sort-menu-status').getAttribute('aria-checked')).toBe('true')
    expect(item('sort-menu-title').getAttribute('aria-checked')).toBe('false')

    item('sort-menu-title').click()
    // No direction: the new column starts in its own.
    expect(w.emitted('sort')).toEqual([['title']])
  })

  it('turns the order round', async () => {
    const w = await openMenu()
    expect(item('sort-menu-asc').getAttribute('aria-checked')).toBe('true')
    item('sort-menu-desc').click()
    expect(w.emitted('sort')).toEqual([['status', 'desc']])
  })

  it('takes more actions, and runs one once the menu has closed', async () => {
    const act = vi.fn()
    const w = await openMenu({
      default: ({ after }: { after: (action: () => void) => void }) =>
        h(DropdownMenuItem, { 'data-testid': 'more', onSelect: () => after(act) }, () => 'More'),
    })
    expect(w.get('[data-testid="sort-menu"]').attributes('aria-label')).toBe('Sort and more')
    item('more').click()
    await vi.waitFor(() => expect(act).toHaveBeenCalledTimes(1))
    expect(item('more')).toBeNull()
  })
})
