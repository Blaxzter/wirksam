// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { AxiosError, type AxiosResponse } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AssignOwnerDialog from '@/components/admin/platform/AssignOwnerDialog.vue'

import type { AdminEventRow, OwnerCandidate } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * Choosing a new owner: nothing is searched under three characters, a pick
 * and a confirmation post the person, the notify choice, the reason and the
 * password, and a refusal about the person goes back to the search.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast }))

const toastApiError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-errors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-errors')>()),
  toastApiError,
}))

const passthrough = { template: '<div><slot /></div>' }
const stubs = {
  ResponsiveDialog: {
    props: ['open'],
    emits: ['update:open'],
    template: '<div v-if="open" role="dialog"><slot /></div>',
  },
  ResponsiveDialogContent: passthrough,
  ResponsiveDialogHeader: passthrough,
  ResponsiveDialogTitle: passthrough,
  ResponsiveDialogDescription: passthrough,
  ResponsiveDialogBody: passthrough,
  ResponsiveDialogFooter: passthrough,
}

const event: AdminEventRow = {
  id: 'e1',
  name: 'Sommerfest Nordstadt',
  is_featured: false,
  status: 'published',
  time_status: 'upcoming',
  visibility: 'private',
  start_date: '2027-07-04',
  end_date: '2027-07-06',
  timezone: 'Europe/Berlin',
  owner: null,
  has_active_owner: false,
  member_count: 38,
  slots_total: 0,
  slots_booked: 0,
  booked_percent: null,
  last_activity_at: '2026-11-10T10:00:00',
}

const candidates: OwnerCandidate[] = [
  { user_id: 'u1', label: 'K. Nowak', email: 'k.nowak@example.org', event_role: 'admin' },
  { user_id: 'u2', label: 'K. Nowicki', email: 'kn@example.org', event_role: null },
]

function problem(status: number, code: string): AxiosError {
  return new AxiosError('refused', String(status), undefined, undefined, {
    status,
    data: { status, code, title: 'refused' },
  } as AxiosResponse)
}

type GetArgs = { url: string; query?: Record<string, unknown> }
const searches = () =>
  api.get.mock.calls.map(([a]) => a as GetArgs).filter((a) => a.url.endsWith('/owner-candidates'))

function mountDialog() {
  return mount(AssignOwnerDialog, {
    props: { open: true, event },
    attachTo: document.body,
    global: { plugins: [i18n], stubs },
  })
}

async function typeSearch(w: ReturnType<typeof mountDialog>, text: string) {
  await w.get('[data-testid="assign-owner-search"]').setValue(text)
  vi.advanceTimersByTime(300)
  await flushPromises()
}

async function pickAndConfirm(w: ReturnType<typeof mountDialog>) {
  await typeSearch(w, 'Nowak')
  await w.findAll('[data-testid="assign-owner-candidate"]')[0]!.trigger('click')
  await w.get('[data-testid="assign-owner-next"]').trigger('click')
  await flushPromises()
  await w.get('[data-testid="critical-confirm-reason"]').setValue('Owner gone, asked by mail')
  await w.get('[data-testid="critical-confirm-password"]').setValue('secret')
  await w.get('[data-testid="critical-confirm-submit"]').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  i18n.global.locale.value = 'en'
  api.get.mockImplementation(({ url }: GetArgs) =>
    Promise.resolve(
      url === '/admin/reauth' ? { data: { valid_until: null } } : { data: candidates },
    ),
  )
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('AssignOwnerDialog', () => {
  it('searches nothing under three characters', async () => {
    const w = mountDialog()
    await typeSearch(w, 'No')
    await typeSearch(w, ' No ')
    expect(searches()).toHaveLength(0)
    expect(w.find('[data-testid="assign-owner-results"]').exists()).toBe(false)
    expect(w.get('[data-testid="assign-owner-next"]').attributes('disabled')).toBeDefined()
  })

  it('searches by name or address once typing pauses, and says who is already in', async () => {
    const w = mountDialog()
    await w.get('[data-testid="assign-owner-search"]').setValue('Now')
    vi.advanceTimersByTime(100)
    await w.get('[data-testid="assign-owner-search"]').setValue('Nowak')
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(searches()).toEqual([
      { url: '/admin/events/e1/owner-candidates', query: { q: 'Nowak' } },
    ])
    const rows = w.findAll('[data-testid="assign-owner-candidate"]')
    expect(rows[0]!.text()).toContain('K. Nowak')
    expect(rows[0]!.text()).toContain('k.nowak@example.org')
    expect(rows[0]!.text()).toContain('already a member, as admin')
    expect(rows[1]!.text()).toContain('not a member yet')
  })

  it('says when nobody was found', async () => {
    api.get.mockImplementation(() => Promise.resolve({ data: [] }))
    const w = mountDialog()
    await typeSearch(w, 'Niemand')
    expect(w.get('[data-testid="assign-owner-no-results"]').text()).toBe(
      'Nobody found for “Niemand”.',
    )
  })

  it('posts the person, the notify choice, the reason and the password', async () => {
    const updated = {
      ...event,
      has_active_owner: true,
      owner: { user_id: 'u1', label: 'K. Nowak', active: true },
    }
    api.post.mockResolvedValue({ data: updated })
    const w = mountDialog()
    await typeSearch(w, 'Nowak')
    await w.findAll('[data-testid="assign-owner-candidate"]')[0]!.trigger('click')
    expect(w.findAll('[data-testid="assign-owner-candidate"]')[0]!.attributes('aria-pressed')).toBe(
      'true',
    )
    await w.get('[data-testid="assign-owner-notify"]').trigger('click')
    await w.get('[data-testid="assign-owner-next"]').trigger('click')
    await flushPromises()

    expect(w.text()).toContain('You are handing “Sommerfest Nordstadt” over to K. Nowak.')
    await w.get('[data-testid="critical-confirm-reason"]').setValue('Owner gone, asked by mail')
    await w.get('[data-testid="critical-confirm-password"]').setValue('secret')
    await w.get('[data-testid="critical-confirm-submit"]').trigger('click')
    await flushPromises()

    expect(api.post).toHaveBeenCalledWith({
      url: '/admin/events/e1/owner',
      body: {
        user_id: 'u1',
        notify: false,
        reason: 'Owner gone, asked by mail',
        password: 'secret',
      },
    })
    expect(w.emitted('done')).toEqual([[updated]])
    expect(w.emitted('update:open')).toEqual([[false]])
    expect(toast.success).toHaveBeenCalledWith('“Sommerfest Nordstadt” now belongs to K. Nowak.')
  })

  it('notifies by default', async () => {
    api.post.mockResolvedValue({ data: event })
    const w = mountDialog()
    await pickAndConfirm(w)
    expect(api.post.mock.calls[0]![0].body).toMatchObject({ notify: true })
  })

  it('goes back to the search when the person already owns the event', async () => {
    api.post.mockRejectedValue(problem(422, 'event.already_owner'))
    const w = mountDialog()
    await pickAndConfirm(w)
    expect(toastApiError).toHaveBeenCalledTimes(1)
    expect(w.find('[data-testid="assign-owner-search"]').exists()).toBe(true)
    expect(w.find('[data-testid="critical-confirm-fields"]').exists()).toBe(false)
    expect(w.get('[data-testid="assign-owner-next"]').attributes('disabled')).toBeDefined()
    expect(w.emitted('done')).toBeUndefined()
  })

  it('stays on the confirmation when the password is wrong', async () => {
    api.post.mockRejectedValue(problem(403, 'admin.password_incorrect'))
    const w = mountDialog()
    await pickAndConfirm(w)
    expect(toastApiError).not.toHaveBeenCalled()
    expect(w.get('[data-testid="critical-confirm-password-error"]').text()).not.toBe('')
    expect(w.find('[data-testid="assign-owner-search"]').exists()).toBe(false)
  })

  it('keeps the search when going back from the confirmation', async () => {
    const w = mountDialog()
    await typeSearch(w, 'Nowak')
    await w.findAll('[data-testid="assign-owner-candidate"]')[1]!.trigger('click')
    await w.get('[data-testid="assign-owner-next"]').trigger('click')
    await flushPromises()
    await w.get('[data-testid="assign-owner-back"]').trigger('click')
    expect(w.findAll('[data-testid="assign-owner-candidate"]')[1]!.attributes('aria-pressed')).toBe(
      'true',
    )
  })

  it('keeps the reason after going back to pick someone else', async () => {
    const w = mountDialog()
    await typeSearch(w, 'Nowak')
    await w.findAll('[data-testid="assign-owner-candidate"]')[0]!.trigger('click')
    await w.get('[data-testid="assign-owner-next"]').trigger('click')
    await flushPromises()
    await w.get('[data-testid="critical-confirm-reason"]').setValue('Owner gone, asked by mail')
    await w.get('[data-testid="assign-owner-back"]').trigger('click')
    await flushPromises()
    await w.findAll('[data-testid="assign-owner-candidate"]')[1]!.trigger('click')
    await w.get('[data-testid="assign-owner-next"]').trigger('click')
    await flushPromises()

    const reason = w.get<HTMLTextAreaElement>('[data-testid="critical-confirm-reason"]')
    expect(reason.element.value).toBe('Owner gone, asked by mail')
    // The grace is still asked again.
    expect(api.get.mock.calls.filter(([a]) => (a as GetArgs).url === '/admin/reauth')).toHaveLength(
      2,
    )
  })

  it('moves focus to where each step starts', async () => {
    const w = mountDialog()
    await typeSearch(w, 'Nowak')
    await w.findAll('[data-testid="assign-owner-candidate"]')[0]!.trigger('click')
    await w.get('[data-testid="assign-owner-next"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.get('[data-testid="critical-confirm-reason"]').element)

    await w.get('[data-testid="assign-owner-back"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.get('[data-testid="assign-owner-search"]').element)
  })
})
