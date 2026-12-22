// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import AuditLogTable from '@/components/admin/platform/AuditLogTable.vue'

import type { AdminAuditPage, AdminAuditRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * The admin log: picking an action sends it as `action` and starts again on
 * the first page, paging sends `skip`, and each row reads as words.
 */

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

// The phone layout is a list; these tests look at the table.
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useMediaQuery: () => ({ value: true }),
}))

function row(over: Partial<AdminAuditRead>): AdminAuditRead {
  return {
    id: 1,
    created_at: '2026-12-10T13:51:00',
    actor_id: 'a',
    actor_label: 'F. A.',
    action: 'event.owner_assigned',
    target_type: 'event',
    target_id: 'e1',
    target_label: 'Sommerfest Nordstadt',
    reason: 'Owner account gone, request by mail',
    confirmed_by_password: true,
    details: { reauth: 'password', new_owner_label: 'K. Nowak' },
    ...over,
  }
}

function page(items: AdminAuditRead[], total = items.length, skip = 0): { data: AdminAuditPage } {
  return { data: { items, total, skip, limit: 50 } }
}

/** The shadcn Select, reduced to what the table uses: a value and a change. */
const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit, slots }) {
    return () =>
      h('div', { 'data-testid': 'select-stub', 'data-value': props.modelValue }, [
        h('button', {
          'data-testid': 'pick-featured',
          onClick: () => emit('update:modelValue', 'event.featured'),
        }),
        slots.default?.(),
      ])
  },
})

function mountLog() {
  return mount(AuditLogTable, {
    global: {
      plugins: [i18n, createPinia()],
      stubs: {
        Select: SelectStub,
        SelectTrigger: { template: '<div><slot /></div>' },
        SelectValue: true,
        SelectContent: { template: '<div><slot /></div>' },
        SelectItem: { template: '<div><slot /></div>' },
        ListPagination: {
          props: ['page', 'total', 'pageSize'],
          emits: ['update:page'],
          template:
            '<button data-testid="next-page" :data-total="total" @click="$emit(\'update:page\', page + 1)" />',
        },
      },
    },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
})

describe('AuditLogTable', () => {
  it('reads a row as words', async () => {
    api.get.mockResolvedValue(
      page([
        row({}),
        row({
          id: 2,
          action: 'personal_data.viewed',
          target_type: 'user',
          target_label: 'K. Nowak',
          reason: null,
          confirmed_by_password: false,
          details: { scope: 'user_profile' },
        }),
        row({
          id: 3,
          action: 'user.suspended',
          target_type: 'user',
          target_label: 'M. W.',
          details: { reauth: 'grace' },
        }),
      ]),
    )
    const w = mountLog()
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith({ url: '/admin/audit', query: { skip: 0, limit: 50 } })

    const first = w.get('[data-testid="audit-row-1"]')
    expect(first.get('[data-testid="audit-row-action"]').text()).toBe('Owner assigned')
    expect(first.get('[data-testid="audit-row-action"]').classes()).toContain('text-destructive')
    expect(first.get('[data-testid="audit-row-target"]').text()).toBe(
      'Event “Sommerfest Nordstadt” → K. Nowak',
    )
    expect(first.text()).toContain('✓ Password')

    const view = w.get('[data-testid="audit-row-2"]')
    expect(view.get('[data-testid="audit-row-target"]').text()).toBe('Profile · Account K. Nowak')
    expect(view.text()).toContain('no reason given')
    expect(view.text()).toContain('not asked')

    expect(w.get('[data-testid="audit-row-3"]').text()).toContain('✓ within 10 minutes')
  })

  it('sends the chosen action and goes back to the first page', async () => {
    api.get.mockResolvedValue(page([row({})], 120))
    const w = mountLog()
    await flushPromises()

    await w.get('[data-testid="next-page"]').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith({ url: '/admin/audit', query: { skip: 50, limit: 50 } })

    await w.get('[data-testid="pick-featured"]').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith({
      url: '/admin/audit',
      query: { skip: 0, limit: 50, action: 'event.featured' },
    })
  })

  it('filters straight away when already on the first page', async () => {
    api.get.mockResolvedValue(page([row({})]))
    const w = mountLog()
    await flushPromises()
    await w.get('[data-testid="pick-featured"]').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(api.get).toHaveBeenLastCalledWith({
      url: '/admin/audit',
      query: { skip: 0, limit: 50, action: 'event.featured' },
    })
  })

  it('says when there is nothing, with or without a filter', async () => {
    api.get.mockResolvedValue(page([]))
    const w = mountLog()
    await flushPromises()
    expect(w.get('[data-testid="audit-log-empty"]').text()).toBe('No entries yet.')
    await w.get('[data-testid="pick-featured"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="audit-log-empty"]').text()).toBe('No entries for this action.')
  })

  it('offers to try again when the log does not load', async () => {
    api.get.mockRejectedValueOnce(new Error('down'))
    const w = mountLog()
    await flushPromises()
    expect(w.find('[data-testid="audit-log-error"]').exists()).toBe(true)
    api.get.mockResolvedValue(page([row({})]))
    await w.get('[data-testid="audit-log-error"] button').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="audit-row-1"]').exists()).toBe(true)
  })
})
