// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import EventJoinRequests from '@/components/events/EventJoinRequests.vue'

import type { EventJoinRequestRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * Letting someone in is one tap; turning them away tells them so, and asks
 * first. What they wrote is what the decision rests on, so all of it can be read.
 */

const api = vi.hoisted(() => ({ post: vi.fn() }))
const dialog = vi.hoisted(() => ({ confirmDestructive: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => dialog }))
vi.mock('@/composables/useAvatarUrl', () => ({ avatarUrlFor: () => null }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

function mountRequests(message: string | null = null) {
  const request = {
    id: 'r1',
    user_id: 'u1',
    user_name: 'Ellis Vaughan',
    user_email: 'ellis@example.org',
    message,
    status: 'pending',
  } as EventJoinRequestRead
  return mount(EventJoinRequests, {
    props: { eventId: 'e1', requests: [request] },
    global: { plugins: [i18n] },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  api.post.mockResolvedValue({})
})

describe('EventJoinRequests', () => {
  it('lets someone in without asking', async () => {
    const w = mountRequests()
    await w.get('[data-testid="btn-approve-request"]').trigger('click')
    await flushPromises()
    expect(dialog.confirmDestructive).not.toHaveBeenCalled()
    expect(api.post).toHaveBeenCalledOnce()
    expect(w.emitted('updated')).toHaveLength(1)
  })

  it('asks before declining, by name', async () => {
    dialog.confirmDestructive.mockResolvedValue(false)
    const w = mountRequests()
    await w.get('[data-testid="btn-decline-request"]').trigger('click')
    await flushPromises()
    expect(dialog.confirmDestructive.mock.calls[0]![0].title).toContain('Ellis Vaughan')
    expect(api.post).not.toHaveBeenCalled()

    dialog.confirmDestructive.mockResolvedValue(true)
    await w.get('[data-testid="btn-decline-request"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledOnce()
  })

  it('shows a short message whole and lets a long one unfold', async () => {
    expect(mountRequests('Hello!').findAll('button')).toHaveLength(2)

    const w = mountRequests('I helped last year. '.repeat(20))
    const text = w.get('[data-testid="join-request-message"]')
    const more = w.findAll('button').find((b) => b.text() === 'Show more')!
    expect(text.classes()).toContain('max-sm:line-clamp-4')
    await more.trigger('click')
    expect(text.classes()).not.toContain('max-sm:line-clamp-4')
    expect(more.attributes('aria-expanded')).toBe('true')
    await more.trigger('click')
    expect(text.classes()).toContain('max-sm:line-clamp-4')
  })
})
