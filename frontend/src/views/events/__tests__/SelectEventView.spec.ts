// @vitest-environment jsdom
import { RouterLinkStub, flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import EventPickerList from '@/components/select-event/EventPickerList.vue'
import NotificationSetupStep from '@/components/select-event/NotificationSetupStep.vue'

import i18n from '@/locales/i18n'
import SelectEventView from '@/views/events/SelectEventView.vue'

const { api, auth, nav, media, toast } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
  auth: {
    selectedEvent: null as Record<string, unknown> | null,
    selectedEventId: null as string | null,
    profile: { phone_number: null },
    setSelectedEvent: vi.fn(() => Promise.resolve()),
    canManageEvent: vi.fn((): boolean => false),
  },
  nav: { query: {} as Record<string, string>, push: vi.fn(), replace: vi.fn() },
  media: { wide: false },
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/stores/sandbox', () => ({ useSandboxStore: () => ({ enabled: false }) }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => ({ query: nav.query }),
  useRouter: () => nav,
}))
vi.mock('@vueuse/core', async (importOriginal) => {
  const { ref } = await import('vue')
  return {
    ...(await importOriginal<typeof import('@vueuse/core')>()),
    useMediaQuery: () => ref(media.wide),
  }
})

const event = (id: string, name: string) => ({
  id,
  name,
  start_date: '2027-05-14',
  end_date: '2027-05-16',
  status: 'published',
  visibility: 'private',
  member_count: 1,
})

async function mountView(mine: unknown[]) {
  api.get.mockImplementation(({ url }: { url: string }) =>
    Promise.resolve({
      data: { items: url === '/tasks/feed' ? [{ available_shifts: 2 }, {}] : mine },
    }),
  )
  const w = mount(SelectEventView, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        SelectEventTopBar: true,
        SandboxStartDialog: true,
        NotificationSetupStep: true,
        RouterLink: RouterLinkStub,
      },
    },
  })
  await flushPromises()
  return w
}

type View = Awaited<ReturnType<typeof mountView>>
const picked = (w: View) => w.findComponent(EventPickerList).props('pendingSelectionId')
/** The panels Tab can reach, in document order. jsdom has no `inert` property, so Vue writes the attribute. */
const reachable = (w: View) =>
  [...w.element.firstElementChild!.children].flatMap((panel, index) =>
    panel.getAttribute('inert') === 'true' ? [] : [index],
  )

beforeEach(() => {
  i18n.global.locale.value = 'en'
  Object.assign(auth, { selectedEvent: null, selectedEventId: null })
  nav.query = {}
  media.wide = false
  vi.clearAllMocks()
  auth.canManageEvent.mockReturnValue(false)
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('SelectEventView: what is picked at the start', () => {
  it('picks the only event', async () => {
    const w = await mountView([event('a', 'Fair')])
    expect(picked(w)).toBe('a')
    expect(w.findComponent(EventPickerList).props('stats')).toEqual({ a: { openShifts: 2 } })
    w.unmount()
  })

  it('picks none of several, and drops one that is no longer listed', async () => {
    auth.selectedEventId = 'ended'
    const w = await mountView([event('a', 'Fair'), event('b', 'Market')])
    expect(picked(w)).toBeNull()
    w.unmount()
  })

  it('keeps the event in use', async () => {
    auth.selectedEventId = 'b'
    const w = await mountView([event('a', 'Fair'), event('b', 'Market')])
    expect(picked(w)).toBe('b')
    w.unmount()
  })
})

describe('SelectEventView: panels on a phone', () => {
  it('opens on the welcome screen, with the rest out of reach', async () => {
    const w = await mountView([event('a', 'Fair')])
    expect(reachable(w)).toEqual([0])
    await w.get('[data-testid="btn-mobile-intro-continue"]').trigger('click')
    await flushPromises()
    expect(reachable(w)).toEqual([1])
    expect(document.activeElement?.tagName).toBe('H1')
    w.unmount()
  })

  it('opens on the list after an event was created', async () => {
    nav.query = { created: 'b' }
    const w = await mountView([event('a', 'Fair'), event('b', 'Market')])
    expect(reachable(w)).toEqual([1])
    expect(picked(w)).toBe('b')
    w.unmount()
  })

  it('locks nothing on a wide screen', async () => {
    media.wide = true
    const w = await mountView([event('a', 'Fair')])
    expect(reachable(w)).toEqual([0, 1, 2, 3])
    w.unmount()
  })
})

describe('SelectEventView: messages', () => {
  it('names the event that is over, also after another was picked', async () => {
    nav.query = { mode: 'expired' }
    auth.selectedEvent = { id: 'old', name: 'Spring fair', is_expired: true }
    const w = await mountView([event('a', 'Fair')])
    expect(w.get('[data-testid="event-expired"]').text()).toContain('Spring fair is over')
    w.unmount()
  })

  it('leads whoever ran the event that is over into its area', async () => {
    nav.query = { mode: 'expired' }
    auth.selectedEvent = { id: 'old', name: 'Spring fair', is_expired: true }
    const link = async () => {
      const w = await mountView([event('a', 'Fair')])
      const found = w.findComponent<typeof RouterLinkStub>('[data-testid="link-expired-manage"]')
      const to = found.exists() ? found.props('to') : null
      w.unmount()
      return to
    }
    expect(await link()).toBeNull()
    auth.canManageEvent.mockReturnValue(true)
    expect(await link()).toEqual({ name: 'manage-overview', params: { eventId: 'old' } })
    // Only on the card that says so, not when the picker was opened to switch.
    nav.query = { mode: 'switch' }
    expect(await link()).toBeNull()
  })

  it('says which event was switched to', async () => {
    nav.query = { mode: 'switch' }
    const w = await mountView([event('a', 'Fair')])
    await w.get('[data-testid="btn-continue-select-event"]').trigger('click')
    await flushPromises()
    expect(auth.setSelectedEvent).toHaveBeenCalledWith('a')
    expect(toast.success).toHaveBeenCalledWith("You're now in Fair.")
    w.unmount()
  })

  it('ends the first setup with the event, not with "switched"', async () => {
    const w = await mountView([event('a', 'Fair')])
    await w.get('[data-testid="btn-continue-select-event"]').trigger('click')
    await flushPromises()
    w.findComponent(NotificationSetupStep).vm.$emit('finish')
    await flushPromises()
    expect(toast.success).toHaveBeenCalledWith("All set. You're now in Fair.")
    w.unmount()
  })
})
