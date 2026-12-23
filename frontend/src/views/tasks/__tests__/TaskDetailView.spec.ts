// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import type { ShiftBatchRead, ShiftRead, TaskRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'
import TaskDetailView from '@/views/tasks/TaskDetailView.vue'

/**
 * How the task page lays out its shifts: days that are over fold away, each
 * series has a name that tells it apart, the shifts come before the cards on a
 * phone, and a page that could not load them does not claim there are none.
 */

const phone = vi.hoisted(() => ({ value: false }))
vi.mock('@vueuse/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vueuse/core')>()
  const { ref } = await import('vue')
  return { ...actual, useMediaQuery: () => ref(phone.value) }
})

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
const dialog = vi.hoisted(() => ({ confirm: vi.fn(), confirmDestructive: vi.fn() }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => dialog }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    profile: { id: 'me', time_format: 'h24' },
    canManageEvent: () => false,
  }),
}))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const task = (overrides: Partial<TaskRead> = {}) =>
  ({
    id: 't1',
    event_id: 'e1',
    name: 'Bar',
    status: 'published',
    start_date: '2026-07-16',
    end_date: '2026-07-20',
    can_manage: false,
    can_manage_shifts: false,
    managers: [{ user_id: 'u-mira', name: 'Mira Lindqvist' }],
    ...overrides,
  }) as TaskRead

const shift = (id: string, date: string, batch: string | null = null) =>
  ({
    id,
    task_id: 't1',
    title: 'Bar 10:00-12:00',
    date,
    start_time: '10:00:00',
    end_time: '12:00:00',
    batch_id: batch,
    current_bookings: 0,
    max_bookings: 2,
  }) as ShiftRead

const batch = (id: string, date: string, label: string) =>
  ({
    id,
    task_id: 't1',
    label,
    start_date: date,
    end_date: date,
    default_start_time: '10:00:00',
    default_end_time: '12:00:00',
  }) as ShiftBatchRead

const server = {
  task: task(),
  shifts: [] as ShiftRead[] | Error,
  batches: [] as ShiftBatchRead[],
}

async function open() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tasks/:eventId', name: 'task-detail', component: TaskDetailView },
      { path: '/:rest(.*)*', name: 'tasks', component: { template: '<div />' } },
    ],
  })
  await router.push('/tasks/t1')
  const w = mount(TaskDetailView, {
    global: {
      plugins: [router, i18n],
      stubs: {
        TaskHelpCall: true,
        TaskInChargeCard: {
          template: '<div data-testid="in-charge" />',
          methods: { reloadInvitations() {} },
        },
        ShiftDetailDialog: true,
        DeleteConfirmationDialog: true,
        SharedListPrintDialog: true,
        TaskActionSheet: true,
        HintTooltip: { template: '<div><slot /></div>' },
      },
    },
  })
  await flushPromises()
  return w
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 6, 18, 8))
  setActivePinia(createPinia())
  i18n.global.locale.value = 'en'
  phone.value = false
  vi.clearAllMocks()
  server.task = task()
  server.shifts = [shift('past', '2026-07-16'), shift('next', '2026-07-19')]
  server.batches = []
  api.get.mockImplementation(({ url }: { url: string }) => {
    if (url === '/tasks/t1') return Promise.resolve({ data: server.task })
    if (url === '/tasks/t1/batches') return Promise.resolve({ data: server.batches })
    if (url === '/bookings/me') return Promise.resolve({ data: { items: [] } })
    if (url === '/shifts/') {
      return server.shifts instanceof Error
        ? Promise.reject(server.shifts)
        : Promise.resolve({ data: { items: server.shifts } })
    }
    return Promise.reject(new Error(`unexpected GET ${url}`))
  })
})
afterEach(() => vi.useRealTimers())

describe('TaskDetailView, days that are over', () => {
  it('fold away until someone opens them', async () => {
    const w = await open()
    expect(w.find('[data-testid="shift-card-past"]').exists()).toBe(false)
    expect(w.find('[data-testid="shift-card-next"]').exists()).toBe(true)
    const toggle = w.get('[data-testid="btn-past-days"]')
    expect(toggle.text()).toBe('Past days (1)')
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(w.find('[data-testid="shift-card-past"]').exists()).toBe(true)
    await toggle.trigger('click')
    expect(w.find('[data-testid="shift-card-past"]').exists()).toBe(false)
  })

  it('stay on screen once the whole task is over', async () => {
    server.shifts = [shift('past', '2026-07-16')]
    const w = await open()
    expect(w.find('[data-testid="btn-past-days"]').exists()).toBe(false)
    const tile = w.get('[data-testid="shift-card-past"]')
    expect(tile.text()).toContain('Over')
    expect(tile.text()).not.toContain('Nobody yet')
  })
})

describe('TaskDetailView, the status', () => {
  it('is left out for a volunteer while the task is published', async () => {
    expect((await open()).find('[data-testid="task-status"]').exists()).toBe(false)
    server.task = task({ status: 'archived' })
    expect((await open()).get('[data-testid="task-status"]').text()).toBe('Archived')
  })
})

describe('TaskDetailView, several series', () => {
  it('names a series by its days and hours where the label only repeats the task', async () => {
    server.shifts = [shift('a', '2026-07-19', 'b1'), shift('b', '2026-07-20', 'b2')]
    server.batches = [batch('b1', '2026-07-19', 'Bar'), batch('b2', '2026-07-20', 'Clean-up')]
    const w = await open()
    expect(w.findAll('h3').map((h) => h.text())).toEqual([
      expect.stringMatching(/^Series .*19, 10:00 – 12:00$/),
      'Clean-up',
    ])
    // The days sit one level below the series.
    expect(w.findAll('h4')).toHaveLength(2)
  })
})

describe('TaskDetailView, loading the shifts', () => {
  it('offers to try again instead of claiming there are none', async () => {
    server.shifts = new Error('offline')
    const w = await open()
    expect(w.text()).not.toContain('No shifts for this task yet.')
    server.shifts = []
    await w.get('[data-testid="load-error-retry"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('No shifts for this task yet.')
  })

  it('moves focus to the heading of the shifts when the button goes', async () => {
    server.shifts = new Error('offline')
    const w = await open()
    document.body.append(w.element)
    server.shifts = [shift('next', '2026-07-19')]
    const retry = w.get<HTMLElement>('[data-testid="load-error-retry"]')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(document.activeElement?.id).toBe('task-shifts-title')
    w.element.remove()
  })
})

describe('TaskDetailView, on a phone', () => {
  const order = (html: string) =>
    html.indexOf('data-testid="in-charge"') < html.indexOf('data-testid="section-shifts"')

  it('puts the shifts before the cards', async () => {
    expect(order((await open()).html())).toBe(true)
    phone.value = true
    expect(order((await open()).html())).toBe(false)
  })
})

describe('TaskDetailView, booking', () => {
  it('asks with the task, the day and a button that says what it does', async () => {
    dialog.confirm.mockResolvedValue(false)
    const w = await open()
    await w.get('[data-testid="shift-card-next"] button').trigger('click')
    await flushPromises()
    expect(dialog.confirm.mock.calls[0][0]).toMatchObject({
      title: 'Sign up for “Bar”?',
      text: 'Sun, Jul 19, 10:00 – 12:00',
      cancelText: 'Not now',
    })
    expect(api.post).not.toHaveBeenCalled()
  })
})
