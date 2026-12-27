// @vitest-environment jsdom
import { flushPromises } from '@vue/test-utils'
import { reactive, ref } from 'vue'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import router from '@/router'

/**
 * "Back" after the guard has sent somebody on. A followed link has to leave the
 * page it was on in the history; going back onto an old address must not add a
 * step, or one would never get past it.
 */

const auth = reactive({
  isAuthenticated: true,
  isActive: true,
  isApproved: true,
  isManager: true,
  roles: ['admin'],
  profile: {},
  selectedEventId: 'e1',
  selectedEvent: { is_expired: false },
  canManageEvent: (id: string) => managed.has(id),
  ensureProfile: () => Promise.resolve({}),
})
const managed = new Set(['e1'])
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/lib/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth-session')>()),
  authSession: { bootstrap: () => Promise.resolve(), isAuthenticated: ref(true) },
}))

// jsdom has no scrolling, and the router restores it.
window.scrollTo = vi.fn() as never

const here = () => router.currentRoute.value.fullPath

/** The browser's own button, and the navigation it sets off. */
async function back() {
  const from = here()
  history.back()
  await vi.waitFor(() => expect(here()).not.toBe(from), { timeout: 10_000 })
  await flushPromises()
}

beforeAll(() => {
  // The pages are not what this is about, and loading them all is slow.
  for (const record of router.getRoutes()) {
    for (const name of Object.keys(record.components ?? {})) {
      record.components![name] = { render: () => null }
    }
  }
})

describe('back after a redirect', () => {
  it('returns to the page the link was on', async () => {
    await router.push('/app/tasks')
    await router.push('/app/bookings')
    // As a notification or a mail has it.
    await router.push('/app/event-settings/e1?tab=people')
    expect(here()).toBe('/app/manage/e1/people')

    await back()
    expect(here()).toBe('/app/bookings')
    await back()
    expect(here()).toBe('/app/tasks')
  })

  it('gets past an address that sends on by now', async () => {
    managed.add('e2')
    await router.push('/app/tasks')
    await router.push('/app/bookings')
    await router.push('/app/manage/e2/people')
    await router.push('/app/admin')
    managed.delete('e2')

    await back()
    expect(here()).toBe('/app/event-settings/e2?tab=people')
    await back()
    expect(here()).toBe('/app/bookings')
  })
})
