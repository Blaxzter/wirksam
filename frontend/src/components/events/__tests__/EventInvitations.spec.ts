// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import EventInvitations from '@/components/events/EventInvitations.vue'

import type { EventInvitationRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * The server keeps listing an invitation past its date until someone withdraws
 * it, so the screen has to say it no longer works. Its timestamps are naive UTC.
 */

const api = vi.hoisted(() => ({ post: vi.fn(), delete: vi.fn() }))
const dialog = vi.hoisted(() => ({ confirmDestructive: vi.fn() }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => dialog }))
vi.mock('vue-sonner', () => ({ toast }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

const PAST = '2020-01-01T12:00:00'
const FUTURE = '2999-01-01T12:00:00'

function invitation(overrides: Partial<EventInvitationRead>): EventInvitationRead {
  return {
    id: 'i1',
    event_id: 'e1',
    role: 'member',
    token: 'tok',
    use_count: 0,
    tasks: [],
    ...overrides,
  } as EventInvitationRead
}

function mountList(invitations: EventInvitationRead[]) {
  return mount(EventInvitations, {
    props: { eventId: 'e1', invitations },
    attachTo: document.body,
    global: { plugins: [i18n] },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
})

describe('EventInvitations', () => {
  it('marks an expired email invitation and keeps a way to withdraw it', () => {
    const w = mountList([invitation({ email: 'a@example.org', expires_at: PAST })])
    expect(w.get('[data-testid="invitation-expired"]').text()).toBe('Expired')
    expect(w.get('[data-testid="invitation-expired-hint"]').text()).toContain('no longer works')
    expect(w.find('[data-testid="btn-revoke-invite"]').exists()).toBe(true)
  })

  it('marks an expired share link and stops offering to copy it', () => {
    const w = mountList([invitation({ expires_at: PAST })])
    expect(w.find('[data-testid="invitation-expired"]').exists()).toBe(true)
    expect(w.get('[data-testid="share-link-row"]').find('[aria-label="Copy link"]').exists()).toBe(
      false,
    )
    expect(
      w.get('[data-testid="share-link-row"]').find('[aria-label="Withdraw invitation"]').exists(),
    ).toBe(true)
  })

  it('leaves invitations alone that are still valid or never expire', () => {
    const w = mountList([
      invitation({ id: 'i1', email: 'a@example.org', expires_at: FUTURE }),
      invitation({ id: 'i2', email: 'b@example.org', expires_at: null }),
      invitation({ id: 'i3', expires_at: FUTURE }),
    ])
    expect(w.find('[data-testid="invitation-expired"]').exists()).toBe(false)
    expect(w.get('[data-testid="share-link-row"]').find('[aria-label="Copy link"]').exists()).toBe(
      true,
    )
  })

  it('says until when a share link works, and nothing for one that never ends', () => {
    const w = mountList([
      invitation({ id: 'i1', expires_at: '2999-01-05T12:00:00' }),
      invitation({ id: 'i2', expires_at: null }),
    ])
    const until = w.findAll('[data-testid="share-link-valid-until"]')
    expect(until).toHaveLength(1)
    expect(until[0]!.text()).toContain('Jan 5, 2999')
  })

  it('names the addresses that cannot be right instead of sending them', async () => {
    const w = mountList([])
    const field = w.get('[data-testid="input-invite-emails"]')
    await field.setValue('anna@example.org, not-an-email')
    await w.get('[data-testid="btn-send-invites"]').trigger('click')
    await flushPromises()

    expect(api.post).not.toHaveBeenCalled()
    const message = w.get('[data-testid="invite-emails-error"]').text()
    expect(message).toContain('not-an-email')
    expect(message).not.toContain('anna@example.org')
    expect(document.activeElement).toBe(field.element)

    await field.setValue('anna@example.org')
    expect(w.find('[data-testid="invite-emails-error"]').exists()).toBe(false)
  })

  it('tells how long a new link works', async () => {
    api.post.mockResolvedValue({ data: invitation({ expires_at: '2999-01-05T12:00:00' }) })
    const w = mountList([])
    await w.get('[data-testid="btn-create-share-link"]').trigger('click')
    await flushPromises()
    expect(toast.success.mock.calls[0]![1].description).toContain('Jan 5, 2999')
  })

  it('asks before withdrawing a link that still works', async () => {
    dialog.confirmDestructive.mockResolvedValue(false)
    const w = mountList([invitation({ expires_at: FUTURE })])
    await w.get('[data-testid="btn-revoke-link"]').trigger('click')
    await flushPromises()
    expect(api.delete).not.toHaveBeenCalled()

    dialog.confirmDestructive.mockResolvedValue(true)
    await w.get('[data-testid="btn-revoke-link"]').trigger('click')
    await flushPromises()
    expect(api.delete).toHaveBeenCalledOnce()
    expect(w.emitted('updated')).toHaveLength(1)
  })

  it('withdraws a mailed or an expired invitation without asking', async () => {
    const w = mountList([
      invitation({ id: 'i1', email: 'a@example.org', expires_at: FUTURE }),
      invitation({ id: 'i2', expires_at: PAST }),
    ])
    await w.get('[data-testid="btn-revoke-invite"]').trigger('click')
    await flushPromises()
    await w.get('[data-testid="btn-revoke-link"]').trigger('click')
    await flushPromises()
    expect(dialog.confirmDestructive).not.toHaveBeenCalled()
    expect(api.delete).toHaveBeenCalledTimes(2)
  })
})
