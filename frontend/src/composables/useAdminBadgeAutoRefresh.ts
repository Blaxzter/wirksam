import { watch } from 'vue'

import { useRoute } from 'vue-router'

import { useAdminBadgeStore } from '@/stores/adminBadge'
import { useAuthStore } from '@/stores/auth'

/**
 * Keeps the superadmin's badge (registrations waiting for a decision) fresh
 * for a navigation that shows it: asked once on arrival, and again on every
 * admin page, where a registration may just have been decided. Nobody else is
 * asked. The sidebar and the phone's bottom nav both call it; the store joins
 * their requests into one.
 */
export function useAdminBadgeAutoRefresh() {
  const authStore = useAuthStore()
  const adminBadge = useAdminBadgeStore()
  const route = useRoute()

  watch(
    () => [authStore.isAdmin, route.name] as const,
    ([isAdmin, name]) => {
      if (isAdmin && (!adminBadge.loaded || String(name ?? '').startsWith('admin-'))) {
        void adminBadge.refresh()
      }
    },
    { immediate: true },
  )
}
