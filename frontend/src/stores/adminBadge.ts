import { ref } from 'vue'

import { defineStore } from 'pinia'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import type { AdminBadge } from '@/client/types.gen'

/**
 * The number on "Users" in the platform's menu and on "Manage platform" in the
 * account menu: registrations waiting for a decision (`GET /admin/badge`). Only
 * a superadmin may ask, so the navigation calls `refresh()` only for one.
 *
 * The account menus of the sidebar and of the phone's top bar are both mounted
 * at once and both ask, so a refresh while one is under way joins it instead of sending a
 * second request. A failure keeps the last number: a badge is no reason to
 * show an error.
 */
export const useAdminBadgeStore = defineStore('adminBadge', () => {
  const { get } = useAuthenticatedClient()

  const pending = ref(0)
  /** Asked at least once (whatever the answer), so the menus know to ask on arrival. */
  const loaded = ref(false)
  let inFlight: Promise<void> | null = null

  function refresh(): Promise<void> {
    if (inFlight) return inFlight
    inFlight = (async () => {
      try {
        const res = await get<{ data: AdminBadge }>({ url: '/admin/badge' })
        pending.value = res.data.pending_registrations
      } catch {
        // Non-critical: keep what is shown.
      } finally {
        loaded.value = true
        inFlight = null
      }
    })()
    return inFlight
  }

  return { pending, loaded, refresh }
})
