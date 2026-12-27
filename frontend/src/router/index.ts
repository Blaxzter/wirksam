import { createRouter, createWebHistory } from 'vue-router'

import { useAuthStore } from '@/stores/auth'

import { isSwitchOn, useAppConfig } from '@/composables/useAppConfig'
import { authGuard as sessionAuthGuard } from '@/composables/useAuth'

import { areaOf, areaRedirect } from '@/lib/areas'
import { SANDBOX_ENDED_KEY, authSession } from '@/lib/auth-session'
import { publicPageFor } from '@/lib/seo'

import { createRoutes } from './routes'

/**
 * E2E signs in by installing a session directly rather than by logging in, so
 * both halves of the real flow have to stand aside here: the guard, and the
 * bootstrap below. The bootstrap is the dangerous one — its `POST /auth/refresh`
 * would answer 401 for a browser that holds no refresh cookie, and a 401 clears
 * the session, including the one the bypass just installed.
 */
const isE2eBypass =
  import.meta.env.VITE_E2E_AUTH_BYPASS === 'true' && document.cookie.includes('e2e_bypass=1')

const authGuard = isE2eBypass ? () => true : sessionAuthGuard

/**
 * The pages a shared list's guests open from a link: the list itself and the
 * page that manages their sign-ups. Whoever opens them may be signed in to an
 * account in any state, or to none, and the page works the same either way.
 */
const GUEST_ROUTES = new Set<string>(['shared-list-public', 'guest-signup-manage'])

const isGuestRoute = (name: unknown) => typeof name === 'string' && GUEST_ROUTES.has(name)

const history = createWebHistory(import.meta.env.BASE_URL)

/**
 * Whether the navigation under way is the browser's Back or Forward. Its entry
 * is in the history already, so a redirect has to take that one's place: pushed
 * on top, it would be what the next Back runs into again.
 */
let travelling = false
history.listen(() => {
  travelling = true
})

const router = createRouter({
  history,
  routes: createRoutes(authGuard),

  /**
   * The landing page is one long document with linkable sections, so a hash
   * has to actually scroll somewhere. `scroll-mt-*` on each section handles
   * the sticky header offset; the router measures by itself and ignores it, so
   * it is passed on as `top`. `savedPosition` keeps the back button returning
   * to where the visitor was. A guest page's hash is the guest's token, not a
   * section.
   *
   * A change of the query alone (a chosen team, a filter, a table's next page)
   * is still the same page, so it stays where it is: on a phone, jumping to
   * the top put what the tap had just opened out of sight. `?tab=` is the
   * exception, because a tab is a page of its own that starts at its top.
   */
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    if (to.hash && !isGuestRoute(to.name)) {
      const target = document.getElementById(to.hash.slice(1))
      const top = target ? parseFloat(getComputedStyle(target).scrollMarginTop) || 0 : 0
      return { el: to.hash, top, behavior: 'smooth' }
    }
    const samePage =
      to.path === from.path && to.hash === from.hash && to.query.tab === from.query.tab
    if (samePage) return false
    return { top: 0 }
  },
})

const landingEnabled = () => isSwitchOn(useAppConfig().LANDING_ENABLED)

const normalizeRoles = (roles: string | string[]) => (Array.isArray(roles) ? roles : [roles])

// Routes that bypass the "must have a selected event" guard, besides those whose
// meta says so (`selectedEventExempt`, the two admin areas)
const SELECTED_EVENT_EXEMPT_ROUTES = new Set<string>([
  'select-event',
  'my-events',
  // Creating an event is the way out of having none, so it cannot sit behind
  // the gate that demands one.
  'event-create',
  // The event worth cloning is usually the one that has just finished, and an
  // expired selection is exactly what this guard bounces. Gating the clone
  // wizard on it would shut the door on its main use.
  'event-clone',
  'event-settings',
  // Scanned from paper, often by someone who hasn't got an event yet. It sorts
  // out the selection itself.
  'event-open',
  // "Did I get my vouchers?" the morning after: the page only reads once the
  // event is over, and without any event it points at the picker.
  'my-vouchers',
  // Who signed up through a list stays worth reading once the event is over,
  // like the vouchers above; the page itself copes without an event.
  'shared-lists',
  'shared-list-create',
  'shared-list-detail',
  'shared-list-edit',
  // The guest pages work without any event, or any account.
  ...GUEST_ROUTES,
  'settings',
  'notification-preferences',
  // An invite link has to work before you belong to anything.
  'invite-accept',
  'account-suspended',
  'account-pending',
  'changelog',
  'preauth-changelog',
  // A wrong address is wrong with or without an event.
  'not-found',
  'unknown-address',
  // The auth screens, for the same reason: an account that was created a second
  // ago has no selected event, and bouncing a verification link into the event
  // picker would swallow the token it was carrying.
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'verify-email',
])

/**
 * Auth screens that make no sense to somebody who is already signed in.
 *
 * `reset-password` and `verify-email` are deliberately absent: both carry a
 * one-shot token that has to be redeemable in whichever browser the mail was
 * opened in, signed in or not.
 */
const SIGNED_IN_REDIRECT_ROUTES = new Set<string>(['login', 'register'])

/**
 * The screens that redeem a one-shot token from a mail, which an account that
 * may not use the app still has to reach. Sending them to the waiting screen
 * would drop the token, and for a pending account the link is often the way
 * out: an address in `SUPERADMIN_EMAILS` waits until its own verification link
 * approves it, usually opened in the very browser that registered.
 */
const MAIL_LINK_ROUTES = new Set<string>(['verify-email', 'reset-password'])

/**
 * Whether this browser is carrying "your demo just ended".
 *
 * Peeked at, never consumed — `SandboxExpiredDialog` on the landing page is
 * what removes it, and removing it here would mean the explanation is thrown
 * away by the very redirect that exists to deliver it.
 */
function sandboxJustEnded(): boolean {
  try {
    return sessionStorage.getItem(SANDBOX_ENDED_KEY) !== null
  } catch {
    // A browser that blocks site data. Nothing to route on.
    return false
  }
}

router.beforeEach(async (to) => {
  const authStore = useAuthStore()
  const routeName = typeof to.name === 'string' ? to.name : ''

  // Await the one-shot session restore instead of polling a loading flag. The
  // first navigation routinely beats the app's own `bootstrap()` to the punch,
  // and deciding this guard against a session that has not been restored yet
  // signs everybody out on every reload.
  if (!isE2eBypass) await authSession.bootstrap()

  // A deployment without the landing page (`LANDING_ENABLED=false`) sends `/`,
  // and the content pages that go with it (`requires` in lib/seo.ts), where the
  // visitor would go from there anyway: in, or to the sign-in screen.
  if (publicPageFor(routeName)?.requires === 'LANDING_ENABLED' && !landingEnabled()) {
    return authStore.isAuthenticated ? { name: 'home' } : { name: 'login' }
  }

  if (authStore.isAuthenticated) {
    try {
      await authStore.ensureProfile()
    } catch (error) {
      console.error('Failed to load user profile for role check:', error)
      // Nor can anybody be let into an admin area without knowing who they are.
      if (to.meta.requiresRole || areaOf(to)) {
        return { name: 'home' }
      }
    }

    // An account that may sign in but not use the app gets told why rather
    // than left on a page where every request comes back 403: suspended by a
    // moderator, or waiting in (or rejected from) the approval queue. A guest
    // page opened from a group chat is the exception: it never uses the
    // account, so it opens whatever state the account is in. So is a link
    // from a mail, whose token would be lost on the way.
    const blockedRoute = !authStore.isActive
      ? 'account-suspended'
      : !authStore.isApproved
        ? 'account-pending'
        : null
    if (
      blockedRoute &&
      routeName !== blockedRoute &&
      !isGuestRoute(routeName) &&
      !MAIL_LINK_ROUTES.has(routeName)
    ) {
      return { name: blockedRoute }
    }
    if (!blockedRoute && (routeName === 'account-suspended' || routeName === 'account-pending')) {
      return { name: 'home' }
    }

    // A bookmarked /login or a stale tab should not present a sign-in form to
    // somebody who is already signed in.
    if (SIGNED_IN_REDIRECT_ROUTES.has(routeName)) {
      return { name: 'home' }
    }

    // A demo guest belongs to exactly one event and the picker is the door out
    // of it — switching away, or asking to join something else, would strand
    // them in an app with nothing left to show. Their event is already
    // selected, so the picker has nothing to offer them either way.
    if (authStore.profile?.is_sandbox && routeName === 'select-event') {
      return { name: 'home' }
    }

    // Between an event's admin area and the members' page, whichever is this
    // person's. Before the gate below, which would send the old address of a
    // finished or never selected event to the picker.
    if (authStore.profile) {
      const elsewhere = areaRedirect(to, {
        canManage: authStore.canManageEvent,
        selectedEventId: authStore.selectedEventId,
      })
      if (elsewhere) return travelling ? { ...elsewhere, replace: true } : elsewhere
    }

    // Selected-event gate: force users without a valid selection into the picker
    const isExempt =
      to.meta.selectedEventExempt === true ||
      SELECTED_EVENT_EXEMPT_ROUTES.has(routeName) ||
      // The team requests of one named event, whichever is selected.
      (routeName === 'teams' && !!to.params.eventId)
    if (authStore.isActive && !isExempt) {
      if (!authStore.selectedEventId) {
        return { name: 'select-event', query: { mode: 'onboarding' } }
      }
      if (authStore.selectedEvent?.is_expired) {
        return { name: 'select-event', query: { mode: 'expired' } }
      }
    }
  }

  if (!authStore.isAuthenticated) {
    // The sign-in screen is the wrong answer for a demo guest whose session was
    // just swept away: they never had a password, so the form in front of them
    // is unusable. `authGuard` cannot know that — it sends every dead session
    // to `login` — so the redirect it starts is caught here on its way past and
    // sent to the landing page, which carries the explanation and the offer of
    // another demo.
    // Without a landing page there is nowhere better than the sign-in screen,
    // and sending it there would bounce straight back here.
    if (routeName === 'login' && sandboxJustEnded() && landingEnabled()) {
      return { name: 'landing' }
    }
    return true
  }

  // Pages that only make sense to someone who runs at least one event. The
  // per-event decision still belongs to the view and the API; this just keeps
  // a participant from landing on an empty management screen.
  if (to.meta.requiresEventManager && !authStore.isManager) {
    return { name: 'home' }
  }

  if (!to.meta.requiresRole) return true

  const requiredRoles = normalizeRoles(to.meta.requiresRole)
  if (!requiredRoles.some((role) => authStore.roles.includes(role))) {
    return { name: 'home' }
  }

  return true
})

router.afterEach(() => {
  travelling = false
})

export default router
