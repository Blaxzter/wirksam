// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import EventMemberPicker from '@/components/events/EventMemberPicker.vue'
import TeamRoster from '@/components/events/teams/TeamRoster.vue'

import type { EventMemberRead, EventTeamRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/** Adding and removing people by keyboard: focus stays in the roster. */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useDialog', () => ({
  useDialog: () => ({ confirmDestructive: async () => true }),
}))
vi.mock('@/composables/useMenuAction', () => ({
  useMenuAction: () => ({ after: (run: () => void) => run(), onCloseAutoFocus: () => {} }),
}))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

enableAutoUnmount(afterEach)

const passthrough = { template: '<div><slot /></div>' }
const person = (id: string) => ({ user_id: id, name: id }) as EventMemberRead
const row = (id: string) => ({
  id: `m-${id}`,
  user_id: id,
  user_name: id,
  role: 'member',
  status: 'approved',
})

let members: ReturnType<typeof row>[]

async function mountRoster() {
  const w = mount(TeamRoster, {
    attachTo: document.body,
    props: {
      eventId: 'e1',
      team: { id: 't1', name: 'Bar', requirements: [] } as unknown as EventTeamRead,
      eventMembers: [person('ann'), person('bo')],
      isEventAdmin: true,
    },
    global: {
      plugins: [i18n],
      stubs: {
        TeamReviewDialog: true,
        EventMemberPicker: {
          name: 'EventMemberPicker',
          props: ['inputId', 'disabled'],
          template: '<input :id="inputId" :disabled="disabled" />',
        },
        DropdownMenu: passthrough,
        DropdownMenuTrigger: passthrough,
        DropdownMenuContent: passthrough,
        DropdownMenuSeparator: true,
        DropdownMenuItem: {
          emits: ['select'],
          template: '<button @click="$emit(\'select\')"><slot /></button>',
        },
      },
    },
  })
  await flushPromises()
  return w
}

beforeEach(() => {
  members = [row('ann')]
  api.get.mockImplementation(async () => ({ data: members }))
  api.post.mockResolvedValue({ data: null })
  api.patch.mockResolvedValue({ data: null })
  api.delete.mockResolvedValue({ data: null })
})

describe('TeamRoster', () => {
  it('is ready for the next name after adding someone', async () => {
    const w = await mountRoster()
    members = [row('ann'), row('bo')]
    w.getComponent(EventMemberPicker).vm.$emit('pick', person('bo'))
    await flushPromises()
    expect(w.find('[data-testid="team-member-row-bo"]').exists()).toBe(true)
    expect(document.activeElement?.id).toBe('team-add-person-t1')
  })

  it('moves to the heading once the row is gone', async () => {
    const w = await mountRoster()
    members = []
    await w.get('[data-testid="btn-remove-team-member"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="team-member-row-ann"]').exists()).toBe(false)
    expect(document.activeElement).toBe(w.get('h3').element)
  })

  it('goes back to the menu button when the row stays', async () => {
    const w = await mountRoster()
    await w.get('[data-testid="btn-toggle-team-lead"]').trigger('click')
    await flushPromises()
    expect(document.activeElement?.id).toBe('team-member-actions-ann')
  })
})
