// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Select } from '@/components/ui/select'

import EventMembers from '@/components/events/EventMembers.vue'

import type { EventMemberRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * Leaving, removing someone and handing the event over can't be taken back, and
 * the first two also cancel bookings, so each of them asks first. A superadmin
 * who does not own the event hands it over through the platform route, with a
 * reason and the password.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), delete: vi.fn(), post: vi.fn() }))
const dialog = vi.hoisted(() => ({ confirm: vi.fn(), confirmDestructive: vi.fn() }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const auth = vi.hoisted(() => ({ platformOnly: false, loadProfile: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => dialog }))
vi.mock('@/composables/useAvatarUrl', () => ({ avatarUrlFor: () => null }))
vi.mock('vue-sonner', () => ({ toast }))
vi.mock('@/lib/api-errors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-errors')>()),
  toastApiError: vi.fn(),
}))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    profile: { id: 'me' },
    ownsOnlyAsSuperadmin: (eventId: string) => auth.platformOnly && eventId === 'e1',
    loadProfile: auth.loadProfile,
  }),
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

function member(user_id: string, name: string, role: EventMemberRead['role']): EventMemberRead {
  return { user_id, name, email: `${user_id}@example.org`, role } as EventMemberRead
}

const MEMBERS = [member('me', 'Mira', 'member'), member('u2', 'Tomas', 'member')]

function mountMembers(props: Partial<InstanceType<typeof EventMembers>['$props']> = {}) {
  return mount(EventMembers, {
    props: { eventId: 'e1', members: MEMBERS, canEdit: true, ...props },
    global: { plugins: [i18n], stubs },
  })
}

async function chooseHeir(w: ReturnType<typeof mountMembers>, userId = 'u2') {
  w.get('[data-testid="transfer-ownership"]')
    .findComponent(Select)
    .vm.$emit('update:modelValue', userId)
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  auth.platformOnly = false
  auth.loadProfile.mockResolvedValue({})
  i18n.global.locale.value = 'en'
  api.get.mockResolvedValue({ data: { valid_until: null } })
})

describe('EventMembers', () => {
  it('asks before leaving, and says that bookings are cancelled', async () => {
    dialog.confirmDestructive.mockResolvedValue(false)
    const w = mountMembers()
    await w.get('[data-testid="btn-leave-event"]').trigger('click')
    await flushPromises()

    expect(dialog.confirmDestructive.mock.calls[0][0].text).toContain('bookings')
    expect(api.delete).not.toHaveBeenCalled()
  })

  it('leaves once confirmed', async () => {
    dialog.confirmDestructive.mockResolvedValue(true)
    api.delete.mockResolvedValue({})
    const w = mountMembers()
    await w.get('[data-testid="btn-leave-event"]').trigger('click')
    await flushPromises()

    expect(api.delete).toHaveBeenCalledWith({ url: '/events/e1/members/me' })
    expect(w.emitted('left')).toHaveLength(1)
  })

  it('names the person when asking before removing them', async () => {
    dialog.confirmDestructive.mockResolvedValue(false)
    const w = mountMembers()
    await w.get('[data-testid="btn-remove-member"]').trigger('click')
    await flushPromises()

    expect(dialog.confirmDestructive.mock.calls[0][0].title).toContain('Tomas')
    expect(api.delete).not.toHaveBeenCalled()
  })

  it('removes someone once confirmed', async () => {
    dialog.confirmDestructive.mockResolvedValue(true)
    api.delete.mockResolvedValue({})
    const w = mountMembers()
    await w.get('[data-testid="btn-remove-member"]').trigger('click')
    await flushPromises()

    expect(api.delete).toHaveBeenCalledWith({ url: '/events/e1/members/u2' })
    expect(w.emitted('updated')).toHaveLength(1)
  })

  it('asks before handing the event over, and hands it over once confirmed', async () => {
    dialog.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    api.post.mockResolvedValue({})
    const w = mountMembers({
      isOwner: true,
      members: [member('me', 'Mira', 'owner'), member('u2', 'Tomas', 'member')],
    })
    await chooseHeir(w)
    expect(w.get('[data-testid="transfer-hint"]').text()).toContain('You stay on')

    await w.get('[data-testid="btn-transfer-ownership"]').trigger('click')
    await flushPromises()
    expect(dialog.confirm.mock.calls[0][0].title).toContain('Tomas')
    expect(api.post).not.toHaveBeenCalled()

    await w.get('[data-testid="btn-transfer-ownership"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith({
      url: '/events/e1/transfer-ownership',
      body: { new_owner_id: 'u2' },
    })
  })

  it('loads the profile again after handing over, before the page reloads the roster', async () => {
    // The owner is an organiser now; the screens decide the next route by
    // the role in the profile, so a stale "owner" would send them wrong.
    dialog.confirm.mockResolvedValue(true)
    api.post.mockResolvedValue({})
    const order: string[] = []
    auth.loadProfile.mockImplementation(async () => {
      order.push('profile')
      return {}
    })
    const w = mountMembers({
      isOwner: true,
      members: [member('me', 'Mira', 'owner'), member('u2', 'Tomas', 'member')],
      onUpdated: () => order.push('updated'),
    })
    await chooseHeir(w)
    await w.get('[data-testid="btn-transfer-ownership"]').trigger('click')
    await flushPromises()

    expect(auth.loadProfile).toHaveBeenCalledOnce()
    expect(order).toEqual(['profile', 'updated'])
    expect(w.emitted('updated')).toHaveLength(1)
  })

  it('still reports the hand-over when the profile cannot be loaded again', async () => {
    dialog.confirm.mockResolvedValue(true)
    api.post.mockResolvedValue({})
    auth.loadProfile.mockRejectedValue(new Error('offline'))
    const w = mountMembers({
      isOwner: true,
      members: [member('me', 'Mira', 'owner'), member('u2', 'Tomas', 'member')],
    })
    await chooseHeir(w)
    await w.get('[data-testid="btn-transfer-ownership"]').trigger('click')
    await flushPromises()

    expect(w.emitted('updated')).toHaveLength(1)
    expect(toast.success).toHaveBeenCalledWith('This event now belongs to its new owner')
  })

  describe('as a superadmin who does not own the event', () => {
    const OWNED = [
      member('o1', 'Olga', 'owner'),
      member('u2', 'Tomas', 'member'),
      member('u3', 'Pia', 'admin'),
    ]

    beforeEach(() => {
      auth.platformOnly = true
    })

    it('says what the platform hand-over does', () => {
      const w = mountMembers({ isOwner: true, members: OWNED })
      expect(w.get('[data-testid="transfer-hint"]').text()).toBe(
        'You do not own this event. As platform administrator you can still choose its owner: ' +
          'they become the only one, and anyone who owns it now stays on as an organiser.',
      )
    })

    it('asks for a reason and the password, then assigns through the platform route', async () => {
      api.post.mockResolvedValue({ data: {} })
      const w = mountMembers({ isOwner: true, members: OWNED })
      await chooseHeir(w)

      await w.get('[data-testid="btn-transfer-ownership"]').trigger('click')
      await flushPromises()
      expect(dialog.confirm).not.toHaveBeenCalled()
      const critical = w.get('[data-testid="critical-confirm-dialog"]')
      expect(critical.text()).toContain('Make Tomas the owner')
      expect(critical.text()).toContain(
        'Tomas becomes the only owner of this event. Anyone who owns it now stays on as an organiser.',
      )
      expect(api.post).not.toHaveBeenCalled()

      await critical.get('[data-testid="critical-confirm-reason"]').setValue('Owner left')
      await critical.get('[data-testid="critical-confirm-password"]').setValue('secret')
      await critical.get('[data-testid="critical-confirm-submit"]').trigger('click')
      await flushPromises()

      expect(api.post).toHaveBeenCalledWith({
        url: '/admin/events/e1/owner',
        body: { reason: 'Owner left', password: 'secret', user_id: 'u2', notify: true },
      })
      expect(api.post).not.toHaveBeenCalledWith(
        expect.objectContaining({ url: '/events/e1/transfer-ownership' }),
      )
      expect(auth.loadProfile).toHaveBeenCalledOnce()
      expect(w.emitted('updated')).toHaveLength(1)
      expect(toast.success).toHaveBeenCalledWith('This event now belongs to its new owner')
      expect(w.find('[data-testid="critical-confirm-dialog"]').exists()).toBe(false)
    })

    it('lets them hand over without telling the new owner', async () => {
      api.post.mockResolvedValue({ data: {} })
      const w = mountMembers({ isOwner: true, members: OWNED })
      await chooseHeir(w)
      await w.get('[data-testid="btn-transfer-ownership"]').trigger('click')
      await flushPromises()

      const critical = w.get('[data-testid="critical-confirm-dialog"]')
      expect(critical.text()).toContain('Let them know')
      await critical.get('[data-testid="platform-transfer-notify"]').trigger('click')
      await critical.get('[data-testid="critical-confirm-reason"]').setValue('Quiet fix')
      await critical.get('[data-testid="critical-confirm-password"]').setValue('secret')
      await critical.get('[data-testid="critical-confirm-submit"]').trigger('click')
      await flushPromises()

      expect(api.post.mock.calls[0]![0].body).toMatchObject({ user_id: 'u2', notify: false })
    })

    it('changes nothing when the dialog is cancelled', async () => {
      const w = mountMembers({ isOwner: true, members: OWNED })
      await chooseHeir(w)
      await w.get('[data-testid="btn-transfer-ownership"]').trigger('click')
      await flushPromises()

      const cancel = w
        .get('[data-testid="critical-confirm-dialog"]')
        .findAll('button')
        .find((b) => b.text() === 'Cancel')!
      await cancel.trigger('click')
      await flushPromises()

      expect(w.find('[data-testid="critical-confirm-dialog"]').exists()).toBe(false)
      expect(api.post).not.toHaveBeenCalled()
      expect(w.emitted('updated')).toBeUndefined()
    })
  })
})
