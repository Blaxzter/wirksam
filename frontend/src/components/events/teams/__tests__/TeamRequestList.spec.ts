// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import TeamRequestList from '@/components/events/teams/TeamRequestList.vue'
import TeamReviewDialog from '@/components/events/teams/TeamReviewDialog.vue'

import type { EventTeamMemberRead, EventTeamRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/** Working through the requests by keyboard: focus goes to the next one. */

const api = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), put: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => ({ confirmDestructive: vi.fn() }) }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

enableAutoUnmount(afterEach)

const teams = [
  { id: 'open', name: 'Bar', requirements: [] },
  { id: 'checked', name: 'Kids', requirements: [{ id: 'q1', label: 'Police certificate' }] },
] as unknown as EventTeamRead[]

const request = (id: string, team: string) =>
  ({ id, user_id: `u-${id}`, user_name: id, team_id: team }) as EventTeamMemberRead

function mountList(rows: EventTeamMemberRead[]) {
  return mount(TeamRequestList, {
    attachTo: document.body,
    props: { eventId: 'e1', requests: rows, teams },
    global: { plugins: [i18n], stubs: { TeamReviewDialog: true } },
  })
}

const focused = () => document.activeElement?.id

beforeEach(() => {
  api.post.mockResolvedValue({ data: null })
})

describe('TeamRequestList', () => {
  it('moves on to the request that took the place of the decided one', async () => {
    const rows = [request('a', 'open'), request('b', 'open')]
    const w = mountList(rows)
    const approve = w.get<HTMLElement>('[data-testid="btn-approve-team-request-a"]')
    approve.element.focus()
    await approve.trigger('click')
    await flushPromises()
    expect(w.emitted('updated')).toHaveLength(1)
    await w.setProps({ requests: rows.slice(1) })
    await flushPromises()
    expect(focused()).toBe('team-request-b')
  })

  describe('from the review dialog', () => {
    const rows = [request('a', 'checked'), request('b', 'checked')]

    async function decided() {
      const w = mountList(rows)
      const review = w.get<HTMLElement>('[data-testid="btn-review-team-request-a"]')
      review.element.focus()
      await review.trigger('click')
      const dialog = w.getComponent(TeamReviewDialog)
      const close = () => {
        const event = new Event('close', { cancelable: true })
        dialog.vm.$emit('closeAutoFocus', event)
        return event
      }
      return { w, dialog, close }
    }

    it('waits until the dialog has gone', async () => {
      const { w, dialog, close } = await decided()
      dialog.vm.$emit('done')
      await w.setProps({ requests: rows.slice(1) })
      await flushPromises()
      expect(focused()).not.toBe('team-request-b')
      expect(close().defaultPrevented).toBe(true)
      expect(focused()).toBe('team-request-b')
    })

    it('waits for the new list when the dialog is faster', async () => {
      const { w, dialog, close } = await decided()
      dialog.vm.$emit('done')
      expect(close().defaultPrevented).toBe(false)
      await w.setProps({ requests: rows.slice(1) })
      await flushPromises()
      expect(focused()).toBe('team-request-b')
    })

    it('leaves focus to the dialog when nothing was decided', async () => {
      const { close } = await decided()
      expect(close().defaultPrevented).toBe(false)
    })
  })
})
