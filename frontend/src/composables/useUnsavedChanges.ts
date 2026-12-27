import { onBeforeUnmount, onMounted } from 'vue'

import { useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { type RouteLocationNormalized, useRouter } from 'vue-router'

import { useAuth } from '@/composables/useAuth'
import { useDialog } from '@/composables/useDialog'
import { menuTrigger } from '@/composables/useMenuAction'

/**
 * Asks before something typed into a form is lost: before the app opens another
 * page, and (in the browser's own words) before the tab is closed or reloaded.
 *
 * `isDirty` is read when the question comes up, so set it back to clean before
 * navigating away from a form that has just been saved. A change of the query
 * or hash alone keeps the page, and the form with it, and is not asked about.
 * A form that also outlives a change of path says so with `keeps`.
 *
 * `confirmLeave()` puts the same question for the ways out inside one page: a
 * tab switch or a cancel button. It is true at once when nothing would be lost.
 */
export function useUnsavedChanges(
  isDirty: () => boolean,
  options: {
    /** This move keeps the form mounted, so there is nothing to ask. */
    keeps?: (to: RouteLocationNormalized, from: RouteLocationNormalized) => boolean
  } = {},
) {
  const { t } = useI18n()
  const { confirm } = useDialog()
  const { isAuthenticated } = useAuth()
  const router = useRouter()

  function confirmLeave(): Promise<boolean> {
    if (!isDirty()) return Promise.resolve(true)
    // A link in a menu goes with its menu: on a no, focus goes to the button
    // that opened it.
    const button = menuTrigger(document.activeElement?.closest('[role="menu"]') ?? null)
    return confirm({
      title: t('common.dialog.unsaved.title'),
      text: t('common.dialog.unsaved.text'),
      confirmText: t('common.dialog.unsaved.confirm'),
      cancelText: t('common.dialog.unsaved.cancel'),
      variant: 'destructive',
      ...(button && { focusInstead: () => button.focus() }),
    })
  }

  /** Already said yes: a redirect on the way must not ask a second time. */
  let leaving = false
  let wasSignedIn = false
  let stopGuarding: (() => void)[] = []

  onMounted(() => {
    wasSignedIn = isAuthenticated.value
    // The router's own hook rather than `onBeforeRouteLeave`, which a component
    // outside a route's view (a dialog, a part of the layout) cannot use.
    stopGuarding = [
      router.beforeEach(async (to, from) => {
        if (leaving || to.path === from.path || options.keeps?.(to, from)) return true
        // Signed out meanwhile: there is no session left to save with.
        if (wasSignedIn && !isAuthenticated.value) return true
        leaving = await confirmLeave()
        return leaving
      }),
      router.afterEach(() => {
        leaving = false
      }),
    ]
  })
  onBeforeUnmount(() => stopGuarding.forEach((stop) => stop()))

  useEventListener('beforeunload', (event: BeforeUnloadEvent) => {
    if (isDirty()) event.preventDefault()
  })

  return { confirmLeave }
}
