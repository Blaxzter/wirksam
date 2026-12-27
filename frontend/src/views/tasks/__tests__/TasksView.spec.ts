// @vitest-environment jsdom
import { type Component, nextTick } from 'vue'

import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type LocationQueryRaw, RouterView, createMemoryHistory, createRouter } from 'vue-router'

import { useTaskFiltersStore } from '@/stores/eventFilters'

import TasksView from '@/views/tasks/TasksView.vue'

import i18n from '@/locales/i18n'

/**
 * The hide-full filter lives in the URL and nowhere else. The filter store
 * outlives the page, so the dashboard's "find a shift" link
 * (`?hide_full=true`) used to leave it on for the rest of the session: "Tasks"
 * in the navigation opened plain /tasks with full shifts still hidden.
 */

const api = vi.hoisted(() => ({
  get: vi.fn(),
  delete: vi.fn(),
}))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    selectedEventId: 'e1',
    selectedEvent: null,
    isManager: false,
    canManageEvent: () => false,
  }),
}))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

/** Like `PostAuthLayout`: a fresh `TasksView` for every full path. */
const Layout = {
  components: { RouterView },
  template: '<RouterView :key="$route.fullPath" />',
}

/** With a fixed `routerViewKey` the page stays and has to read the new URL itself. */
const FixedLayout = { components: { RouterView }, template: '<RouterView />' }

let page: VueWrapper
afterEach(() => page?.unmount())

async function mountAt(query: LocationQueryRaw = {}, layout: Component = Layout) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'tasks', path: '/app/tasks', component: TasksView }],
  })
  await router.push({ name: 'tasks', query })
  await router.isReady()
  page = mount(layout, {
    attachTo: document.body,
    global: {
      plugins: [i18n, router],
      stubs: {
        TaskQuickView: true,
        TaskListView: true,
        TaskCalendarView: true,
        TaskFilterMenu: true,
        ShiftDetailDialog: true,
        DeleteConfirmationDialog: true,
      },
    },
  })
  await flushPromises()
  return router
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  api.get.mockReset()
  api.get.mockResolvedValue({ data: { items: [] } })
})

describe('TasksView: the hide-full filter', () => {
  it('turns on from a "find a shift" link', async () => {
    const router = await mountAt({ hide_full: 'true' })

    expect(useTaskFiltersStore().hideFullShifts).toBe(true)
    expect(router.currentRoute.value.query.hide_full).toBe('true')
  })

  it('is off again when Tasks is opened from the navigation', async () => {
    const router = await mountAt({ hide_full: 'true' })

    await router.push({ name: 'tasks' })
    await flushPromises()

    expect(useTaskFiltersStore().hideFullShifts).toBe(false)
    expect(router.currentRoute.value.query).not.toHaveProperty('hide_full')
  })

  it('stays on across the remount that switching it on in the menu causes', async () => {
    const router = await mountAt()

    useTaskFiltersStore().hideFullShifts = true
    await flushPromises()

    expect(router.currentRoute.value.query.hide_full).toBe('true')
    expect(useTaskFiltersStore().hideFullShifts).toBe(true)
  })
})

const feedQueries = () =>
  api.get.mock.calls.filter(([r]) => r.url === '/tasks/feed').map(([r]) => r.query)

describe('TasksView: what it loads', () => {
  it('asks for the shifts still open in the cards view too', async () => {
    await mountAt({ view: 'box' })
    expect(feedQueries().at(-1)).toMatchObject({ view: 'list', days: 1 })
  })

  it('shows the answer to the last question, whichever comes in last', async () => {
    const answers: ((names: string[]) => void)[] = []
    api.get.mockImplementation(({ url }) =>
      url === '/tasks/feed'
        ? new Promise((resolve) =>
            answers.push((ids) => resolve({ data: { items: ids.map((id) => ({ id })) } })),
          )
        : Promise.resolve({ data: { items: [] } }),
    )
    await mountAt({ view: 'list' }, FixedLayout)
    useTaskFiltersStore().bookableOnly = true
    await flushPromises()
    expect(answers).toHaveLength(2)

    answers[1](['new'])
    await flushPromises()
    answers[0](['old'])
    await flushPromises()

    const list = page.getComponent({ name: 'TaskQuickView' })
    expect((list.props('tasks') as { id: string }[]).map((t) => t.id)).toEqual(['new'])
  })

  it('does not search any more once it has been left', async () => {
    await mountAt({ view: 'list' }, FixedLayout)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    useTaskFiltersStore().searchQuery = 'grill'
    await nextTick()
    page.unmount()
    const before = feedQueries().length
    vi.runAllTimers()
    vi.useRealTimers()
    expect(feedQueries()).toHaveLength(before)
  })

  it('waits for the calendar to say which dates it shows', async () => {
    await mountAt({ view: 'calendar' })
    expect(feedQueries()).toEqual([])
    page
      .getComponent({ name: 'TaskCalendarView' })
      .vm.$emit('update:dateRange', { from: '2026-12-01', to: '2026-12-31' })
    await flushPromises()
    expect(feedQueries()).toHaveLength(1)
    expect(feedQueries()[0]).toMatchObject({ view: 'calendar', date_from: '2026-12-01' })
  })
})

describe('TasksView: an empty list', () => {
  it('names the search and clears it, with focus back in the field', async () => {
    const router = await mountAt({ view: 'list', search: 'grill' }, FixedLayout)
    expect(page.get('[data-testid="tasks-empty"]').text()).toContain('Nothing found for “grill”')

    await page.get('[data-testid="btn-clear-search-and-filters"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query).not.toHaveProperty('search')
    expect(document.activeElement).toBe(page.get('[data-testid="input-search"]').element)
    expect(page.get('[data-testid="tasks-empty"]').text()).toContain('Nothing to sign up for')
  })
})

describe("TasksView: the dashboard's staffing filter", () => {
  it('reads it from the link, looks far enough ahead and says so', async () => {
    await mountAt({ view: 'list', staffing: 'nobody', days: '10' }, FixedLayout)
    expect(useTaskFiltersStore().staffing).toEqual({ kind: 'nobody', days: 10 })
    await vi.waitFor(() => expect(feedQueries().at(-1)).toMatchObject({ days: 15 }), {
      timeout: 4_000,
    })
    expect(page.get('[data-testid="chip-staffing"]').text()).toContain('next 10 days')
  })

  it.each([['0'], ['40'], ['x']])('falls back to a week for days=%s', async (days) => {
    await mountAt({ view: 'list', staffing: 'short', days })
    expect(useTaskFiltersStore().staffing).toEqual({ kind: 'short', days: 7 })
  })

  it('goes with one press on its chip', async () => {
    const router = await mountAt({ view: 'list', staffing: 'nobody', days: '7' }, FixedLayout)
    await page.get('[data-testid="chip-staffing"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).not.toHaveProperty('staffing')
    expect(page.find('[data-testid="chip-staffing"]').exists()).toBe(false)
  })

  it('follows a link to the page it is already on', async () => {
    const router = await mountAt({ view: 'list', staffing: 'nobody', days: '7' }, FixedLayout)
    await router.push({ name: 'tasks' })
    await flushPromises()
    expect(useTaskFiltersStore().staffing).toBeNull()
  })
})
