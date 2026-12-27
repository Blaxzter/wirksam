import type {
  NavigationGuard,
  RouteLocationNormalizedLoadedGeneric,
  RouteRecordRaw,
} from 'vue-router'

import type { BreadcrumbItem } from '@/stores/breadcrumb'

import { type Area, MANAGE_SECTIONS, type ManageSection } from '@/lib/areas'
import { DOC_PAGES, docId, docPath, docRouteName } from '@/lib/content-pages'
import { DEFAULT_PUBLIC_LOCALE, PUBLIC_LOCALES } from '@/lib/seo'
import i18n from '@/locales/i18n'

const PREFIXED_LOCALES = PUBLIC_LOCALES.filter((locale) => locale !== DEFAULT_PUBLIC_LOCALE)

// Extend route meta to include breadcrumbs and layout
declare module 'vue-router' {
  interface RouteMeta {
    breadcrumbs?: BreadcrumbItem[]
    layout?: 'preauth' | 'postauth' | 'minimal'
    /** Route renders its own full-bleed sections; the pre-auth shell skips its page container. */
    fullBleed?: boolean
    /** Platform-wide role. Only 'admin' (superadmin) is still meaningful. */
    requiresRole?: string | string[]
    /**
     * Requires owner/admin on *some* event. Per-event checks still happen in
     * the view and on the server — this only keeps the nav honest by hiding
     * pages a participant could never use.
     */
    requiresEventManager?: boolean
    /**
     * The page fills exactly the space below the header and the document does
     * not scroll (the venue map). Its root should be `flex-1 min-h-0`.
     */
    fullHeight?: boolean
    /**
     * What `PostAuthLayout` keys its `RouterView` by. A fixed string keeps a
     * page mounted while only its params or query change; without one, every
     * change of the full path remounts it.
     */
    routerViewKey?: string | ((route: RouteLocationNormalizedLoadedGeneric) => string)
    /** `lib/page-head.ts` asks search engines not to index the page or follow its links. */
    noindex?: boolean
    /**
     * The page's `<title>`, as an i18n key; `lib/page-head.ts` puts " · WirkSam"
     * behind it. Only for a page without breadcrumbs: the others are titled
     * after their last one. In an admin area its name comes in between.
     */
    titleKey?: string
    /** Which admin area the page belongs to; missing means the everyday app. */
    area?: Area
    /** Section of the event area; read by EventManageView. */
    section?: ManageSection
    /** Opens without a selected (or with an expired) event. */
    selectedEventExempt?: boolean
    /** "Back to the app" never returns here: wizards and pass-through pages. */
    noReturn?: boolean
  }
}

/**
 * The route table, kept apart from `index.ts` so it can be built without a
 * browser. The build-time prerender (`scripts/prerender.mjs`) renders the public
 * pages from these same records, with a guard that lets everything through —
 * which is why the guard is a parameter instead of an import.
 */
export function createRoutes(authGuard: NavigationGuard): RouteRecordRaw[] {
  return [
    // Layout wrappers as parent routes
    // The public pages exist once per language: bare for English, under `/de`
    // for German, so a crawler can index both and each gets its own URL. Named
    // links inherit the param, so a visitor who arrived in German stays there.
    // `lib/page-head.ts` sets the app locale from it.
    {
      path: `/:locale(${PREFIXED_LOCALES.join('|')})?`,
      name: 'preauth-layout',
      component: () => import('@/layout/PreAuthLayout.vue'),
      children: [
        {
          path: '',
          name: 'landing',
          component: () => import('@/views/preauth/LandingView.vue'),
          meta: { fullBleed: true },
        },
        // The About and How-It-Works pages were folded into the landing page as
        // sections. Both paths were linked from outside the app, so they keep
        // working as redirects to the anchor that replaced them.
        {
          path: 'about',
          name: 'about',
          redirect: { name: 'landing', hash: '#about' },
        },
        {
          path: 'how-it-works',
          name: 'how-it-works',
          redirect: { name: 'landing', hash: '#how-it-works' },
        },
        // Content pages for search: a comparison with other tools, and one page
        // per kind of event (`lib/content-pages.ts`). Same path in every
        // language, like the rest of the public shell.
        {
          path: 'alternatives',
          name: 'alternatives',
          component: () => import('@/views/preauth/AlternativesView.vue'),
          meta: { fullBleed: true },
        },
        {
          path: 'use-cases/club-festival',
          name: 'use-case-club-festival',
          component: () => import('@/views/preauth/UseCaseView.vue'),
          props: { useCase: 'clubFestival' },
          meta: { fullBleed: true },
        },
        // What everything does and how to set it up, written out in full.
        // Markdown in `src/docs/`, listed in `lib/content-pages.ts`.
        {
          path: 'features',
          name: 'features',
          component: () => import('@/views/preauth/DocsHubView.vue'),
          props: { kind: 'feature' },
          meta: { fullBleed: true },
        },
        {
          path: 'guides',
          name: 'guides',
          component: () => import('@/views/preauth/DocsHubView.vue'),
          props: { kind: 'guide' },
          meta: { fullBleed: true },
        },
        ...DOC_PAGES.map((page) => ({
          path: docPath(page).slice(1),
          name: docRouteName(page),
          component: async () => {
            // The text before the page, so the page never shows without it.
            const { loadDoc } = await import('@/lib/docs-content')
            await loadDoc(docId(page), i18n.global.locale.value)
            return import('@/views/preauth/DocPageView.vue')
          },
          props: { id: docId(page) },
          meta: { fullBleed: true },
        })),
        {
          path: 'privacy',
          name: 'privacy',
          component: () => import('@/views/preauth/PrivacyView.vue'),
        },
        {
          path: 'terms',
          name: 'terms',
          component: () => import('@/views/preauth/TermsView.vue'),
        },
        {
          path: 'impressum',
          name: 'impressum',
          component: () => import('@/views/preauth/ImpressumView.vue'),
        },
        {
          path: 'changelog/:version?',
          name: 'preauth-changelog',
          component: () => import('@/views/ChangelogView.vue'),
        },
      ],
    },
    {
      path: '/app',
      name: 'postauth-layout',
      redirect: { name: 'home' },
      component: () => import('@/layout/PostAuthLayout.vue'),
      beforeEnter: authGuard,
      children: [
        {
          path: 'home',
          name: 'home',
          component: () => import('@/views/HomeView.vue'),
          meta: {
            breadcrumbs: [{ title: 'Home', titleKey: 'navigation.breadcrumbs.home' }],
          },
        },
        {
          path: 'availability',
          name: 'availability',
          component: () => import('@/views/events/AvailabilityView.vue'),
          meta: {
            breadcrumbs: [{ title: 'Availability', titleKey: 'duties.availability.title' }],
          },
        },
        {
          // `:eventId?` falls back to the selected event, like event-settings.
          // One view key, so `?plan=` / `?location=` updates don't remount the map.
          path: 'map/:eventId?',
          name: 'event-map',
          component: () => import('@/views/events/VenueMapView.vue'),
          meta: {
            routerViewKey: 'event-map',
            fullHeight: true,
            breadcrumbs: [{ title: 'Map', titleKey: 'venueMap.title' }],
          },
        },
        {
          // `:eventId?` falls back to the selected event, like event-map.
          // `?team=<id>` opens and scrolls to one team; it must not remount
          // the page, hence the fixed view key.
          path: 'teams/:eventId?',
          name: 'teams',
          component: () => import('@/views/events/TeamsView.vue'),
          meta: {
            routerViewKey: 'teams',
            breadcrumbs: [{ title: 'Teams', titleKey: 'teams.page.title' }],
          },
        },
        // Shared lists: public sign-up links. Not `requiresEventManager`, as
        // for task-edit: the people in charge of a task share it too. The view
        // sends everyone else away, and the server decides per request.
        // `:eventId?` falls back to the selected event. The page keeps its
        // tab, filters, sort and page in the query, so a fixed view key stops
        // each of them from remounting it.
        {
          path: 'shared-lists/:eventId?',
          name: 'shared-lists',
          component: () => import('@/views/shared-lists/SharedListsView.vue'),
          meta: {
            routerViewKey: 'shared-lists',
            breadcrumbs: [
              { title: 'Shared lists', titleKey: 'navigation.sidebar.items.sharedLists.label' },
            ],
          },
        },
        // `?from=<listId>` starts a new list as a copy of another, `?tasks=<id,id>`
        // with those tasks picked.
        {
          path: 'shared-lists/:eventId/new',
          name: 'shared-list-create',
          component: () => import('@/views/shared-lists/SharedListWizardView.vue'),
          meta: {
            breadcrumbs: [
              {
                title: 'Shared lists',
                titleKey: 'navigation.sidebar.items.sharedLists.label',
                to: { name: 'shared-lists' },
              },
              { title: 'Share a list', titleKey: 'navigation.breadcrumbs.sharedListCreate' },
            ],
          },
        },
        // One list: its link, sign-ups, tasks and settings. Below `new`, which
        // ranks above it as a static segment; a list id is never "new".
        {
          path: 'shared-lists/:eventId/:listId',
          name: 'shared-list-detail',
          component: () => import('@/views/shared-lists/SharedListDetailView.vue'),
          meta: {
            breadcrumbs: [
              {
                title: 'Shared lists',
                titleKey: 'navigation.sidebar.items.sharedLists.label',
                to: { name: 'shared-lists' },
              },
              { title: 'List', titleKey: 'navigation.breadcrumbs.sharedListDetail' },
            ],
          },
        },
        {
          path: 'shared-lists/:eventId/:listId/edit',
          name: 'shared-list-edit',
          component: () => import('@/views/shared-lists/SharedListWizardView.vue'),
          meta: {
            breadcrumbs: [
              {
                title: 'Shared lists',
                titleKey: 'navigation.sidebar.items.sharedLists.label',
                to: { name: 'shared-lists' },
              },
              { title: 'Edit list', titleKey: 'navigation.breadcrumbs.sharedListEdit' },
            ],
          },
        },
        {
          path: 'print',
          name: 'event-print',
          component: () => import('@/views/events/PrintView.vue'),
          meta: {
            breadcrumbs: [
              { title: 'Tasks', titleKey: 'duties.tasks.title', to: { name: 'tasks' } },
              { title: 'Print', titleKey: 'duties.events.detail.nav.print' },
            ],
          },
        },
        {
          // `?tab=` switches tabs in place: keyed by the full path, every tab
          // would remount the page and load the whole event again. A different
          // event is the view's own watcher's job. Whoever runs the event is
          // sent on to its admin area, so "Back to the app" from there must not
          // lead here again.
          path: 'event-settings/:eventId?',
          name: 'event-settings',
          component: () => import('@/views/events/EventSettingsView.vue'),
          meta: {
            routerViewKey: 'event-settings',
            noReturn: true,
            breadcrumbs: [{ title: 'Event Details', titleKey: 'duties.events.detail.title' }],
          },
        },
        {
          path: 'events',
          name: 'my-events',
          component: () => import('@/views/admin/AdminEventsView.vue'),
          meta: {
            requiresEventManager: true,
            breadcrumbs: [
              { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
              { title: 'My Events', titleKey: 'admin.events.title' },
            ],
          },
        },
        {
          // Deliberately not `requiresEventManager`: running your first event
          // is how you become a manager, and the picker offers this to a
          // brand-new account.
          path: 'events/create',
          name: 'event-create',
          component: () => import('@/views/events/EventCreateView.vue'),
          meta: {
            noReturn: true,
            breadcrumbs: [
              { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
              { title: 'Create Event', titleKey: 'duties.events.createView.title' },
            ],
          },
        },
        {
          // The QR code on a printed event sheet. The static segments above
          // and below outrank it.
          path: 'events/:eventId',
          name: 'event-open',
          component: () => import('@/views/events/EventOpenView.vue'),
          meta: { noReturn: true },
        },
        {
          // Cloning last year's event is the point of this screen, and last
          // year's event is expired — see SELECTED_EVENT_EXEMPT_ROUTES.
          path: 'events/clone/:sourceId',
          name: 'event-clone',
          component: () => import('@/views/events/EventCloneView.vue'),
          meta: {
            noReturn: true,
            requiresEventManager: true,
            breadcrumbs: [
              { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
              { title: 'My Events', titleKey: 'admin.events.title', to: { name: 'my-events' } },
              { title: 'Clone Event', titleKey: 'duties.events.clone.title' },
            ],
          },
        },
        {
          path: 'tasks',
          name: 'tasks',
          component: () => import('@/views/tasks/TasksView.vue'),
          meta: {
            // Search, filters and calendar position live in the query: keyed by the
            // full path, every letter typed would remount the page and drop focus.
            routerViewKey: 'tasks',
            breadcrumbs: [{ title: 'Tasks', titleKey: 'duties.tasks.title' }],
          },
        },
        {
          path: 'tasks/create',
          name: 'task-create',
          component: () => import('@/views/tasks/TaskCreateView.vue'),
          meta: {
            noReturn: true,
            requiresEventManager: true,
            breadcrumbs: [
              { title: 'Tasks', titleKey: 'duties.tasks.title', to: { name: 'tasks' } },
              { title: 'Create Task', titleKey: 'duties.tasks.createView.title' },
            ],
          },
        },
        {
          path: 'tasks/:eventId/edit',
          name: 'task-edit',
          component: () => import('@/views/tasks/TaskEditView.vue'),
          // Not `requiresEventManager`: the task's people in charge edit it
          // too. The view sends everyone else back to the task.
          meta: {
            breadcrumbs: [
              { title: 'Tasks', titleKey: 'duties.tasks.title', to: { name: 'tasks' } },
              { title: 'Edit Task', titleKey: 'duties.tasks.editView.title' },
            ],
          },
        },
        {
          path: 'tasks/:eventId/add-shifts',
          name: 'task-add-shifts',
          component: () => import('@/views/tasks/TaskAddShiftsView.vue'),
          // Not `requiresEventManager`, as for task-edit.
          meta: {
            breadcrumbs: [
              { title: 'Tasks', titleKey: 'duties.tasks.title', to: { name: 'tasks' } },
              { title: 'Add Shifts', titleKey: 'duties.tasks.addShiftsView.title' },
            ],
          },
        },
        {
          path: 'tasks/:eventId',
          name: 'task-detail',
          component: () => import('@/views/tasks/TaskDetailView.vue'),
          meta: {
            breadcrumbs: [
              { title: 'Tasks', titleKey: 'duties.tasks.title', to: { name: 'tasks' } },
              { title: 'Task Details', titleKey: 'duties.tasks.detail.title' },
            ],
          },
        },
        {
          path: 'bookings',
          name: 'my-bookings',
          component: () => import('@/views/bookings/MyBookingsView.vue'),
          meta: {
            breadcrumbs: [{ title: 'My Bookings', titleKey: 'duties.bookings.title' }],
          },
        },
        {
          // `:eventId?` falls back to the selected event. Exempt from the
          // expired-event guard (router/index.ts), so a volunteer can still
          // look up their vouchers the morning after.
          path: 'vouchers/:eventId?',
          name: 'my-vouchers',
          component: () => import('@/views/vouchers/MyVouchersView.vue'),
          meta: {
            breadcrumbs: [{ title: 'My vouchers', titleKey: 'vouchers.myTitle' }],
          },
        },
        {
          // Not `requiresEventManager`: volunteers on shift at a stand redeem
          // here too. The static `redeem` segment outranks `vouchers/:eventId?`.
          // `?task=` picks the point; the fixed view key keeps a change of it
          // from remounting the page, which would restart the camera.
          path: 'vouchers/redeem/:eventId?',
          name: 'voucher-redeem',
          component: () => import('@/views/vouchers/RedeemVouchersView.vue'),
          meta: {
            routerViewKey: 'voucher-redeem',
            breadcrumbs: [
              { title: 'My vouchers', titleKey: 'vouchers.myTitle', to: { name: 'my-vouchers' } },
              { title: 'Redeem vouchers', titleKey: 'vouchers.redeem.title' },
            ],
          },
        },
        {
          path: 'bookings/:bookingId',
          name: 'booking-detail',
          component: () => import('@/views/bookings/BookingDetailView.vue'),
          meta: {
            breadcrumbs: [
              {
                title: 'My Bookings',
                titleKey: 'duties.bookings.title',
                to: { name: 'my-bookings' },
              },
              { title: 'Booking Details', titleKey: 'duties.bookings.detail.title' },
            ],
          },
        },
        {
          path: 'changelog/:version?',
          name: 'changelog',
          component: () => import('@/views/ChangelogView.vue'),
          meta: {
            routerViewKey: 'changelog',
            breadcrumbs: [
              { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
              { title: "What's New", titleKey: 'changelog.title' },
            ],
          },
        },
        {
          path: 'notifications',
          name: 'notifications',
          component: () => import('@/views/NotificationsView.vue'),
          meta: {
            breadcrumbs: [
              { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
              { title: 'Inbox', titleKey: 'notifications.inboxTitle' },
            ],
          },
        },
        {
          path: 'settings/notification-preferences',
          name: 'notification-preferences',
          component: () => import('@/views/NotificationPreferencesView.vue'),
          meta: {
            breadcrumbs: [
              { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
              {
                title: 'Settings',
                titleKey: 'navigation.breadcrumbs.settings',
                to: { name: 'settings' },
              },
              { title: 'Notifications', titleKey: 'notifications.preferences.title' },
            ],
          },
        },
        {
          path: 'settings/:section?',
          name: 'settings',
          component: () => import('@/views/UserSettingsView.vue'),
          meta: {
            routerViewKey: 'settings',
            breadcrumbs: [
              { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
              { title: 'Settings', titleKey: 'navigation.breadcrumbs.settings' },
            ],
          },
        },
        {
          path: 'reporting',
          name: 'reporting',
          component: () => import('@/views/admin/ReportingView.vue'),
          meta: {
            // The date range goes into the query; a new page for it would drop focus.
            routerViewKey: 'reporting',
            requiresEventManager: true,
            breadcrumbs: [
              { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
              { title: 'Reports', titleKey: 'admin.reporting.title' },
            ],
          },
        },
        // One event's admin area. The pages share a view, which stays mounted
        // while only the page changes, so nothing typed into a form is lost;
        // another event gets a view of its own. `areaRedirect` (`lib/areas.ts`)
        // decides who may enter and sends the old `event-settings` addresses
        // here. The names must not start with `admin-`: that prefix makes
        // `useAdminBadgeAutoRefresh` ask for the platform's badge.
        {
          path: 'manage/:eventId',
          meta: {
            area: 'event',
            // The event is in the address, and one that is over is still managed.
            selectedEventExempt: true,
            routerViewKey: (route) => `manage:${String(route.params.eventId)}`,
          },
          children: MANAGE_SECTIONS.map((section) => ({
            path: section === 'overview' ? '' : section,
            name: `manage-${section}`,
            component: () => import('@/views/events/EventManageView.vue'),
            meta: { section, titleKey: `areas.event.nav.${section}` },
          })),
        },
        // The superadmin's platform pages. They are about the whole platform,
        // not one event, and a fresh deployment's first superadmin has no event
        // to select yet. Children inherit the meta, so a new page is protected
        // without repeating it.
        {
          path: 'admin',
          meta: { area: 'platform', requiresRole: 'admin', selectedEventExempt: true },
          children: [
            {
              path: '',
              name: 'admin-overview',
              component: () => import('@/views/admin/PlatformOverviewView.vue'),
              meta: { titleKey: 'adminPlatform.nav.overview' },
            },
            {
              path: 'events',
              name: 'admin-events',
              component: () => import('@/views/admin/PlatformEventsView.vue'),
              // Search, filter and page live in the query, as for `tasks`.
              meta: { titleKey: 'adminPlatform.nav.events', routerViewKey: 'admin-events' },
            },
            {
              path: 'activity',
              name: 'admin-activity',
              component: () => import('@/views/admin/PlatformActivityView.vue'),
              meta: { titleKey: 'adminPlatform.nav.activity', routerViewKey: 'admin-activity' },
            },
            {
              path: 'users',
              name: 'admin-users',
              component: () => import('@/views/admin/UsersView.vue'),
              meta: { titleKey: 'admin.users.title' },
            },
          ],
        },
      ],
    },
    {
      path: '/print',
      name: 'print-layout',
      component: () => import('@/layout/PrintLayout.vue'),
      beforeEnter: authGuard,
      children: [
        {
          path: 'tasks/:taskId',
          name: 'print-task',
          component: () => import('@/views/print/PrintTaskView.vue'),
          meta: { titleKey: 'duties.events.detail.nav.print' },
        },
        {
          path: 'events/:eventId',
          name: 'print-event',
          component: () => import('@/views/print/PrintEventView.vue'),
          meta: { titleKey: 'duties.events.detail.nav.print' },
        },
        {
          // A shared list's notice; readable by whoever may read the list.
          path: 'lists/:listId',
          name: 'print-list',
          component: () => import('@/views/print/PrintListView.vue'),
          meta: { titleKey: 'duties.events.detail.nav.print' },
        },
      ],
    },
    {
      path: '/',
      name: 'no-layout',
      redirect: { name: 'landing' },
      component: () => import('@/layout/NoLayout.vue'),
      children: [
        // Both describe the signed-in account, so both need one: without it the
        // view has no status to read and fell back to "not approved", telling a
        // signed-out visitor their registration had been turned down.
        {
          path: 'account-suspended',
          name: 'account-suspended',
          component: () => import('@/views/AccountSuspendedView.vue'),
          beforeEnter: authGuard,
          meta: { titleKey: 'common.accountSuspended.title' },
        },
        // Same screen, other reason: the account is waiting in (or was turned
        // away from) the approval queue. The view reads which from the store.
        {
          path: 'account-pending',
          name: 'account-pending',
          component: () => import('@/views/AccountSuspendedView.vue'),
          beforeEnter: authGuard,
          meta: { titleKey: 'navigation.user.actions.account' },
        },
      ],
    },
    // The five public auth screens. They have their own frame rather than
    // sitting in `NoLayout`: they paint a full-bleed split screen, and
    // `NoLayout`'s centred container would inset it and cap its width. They
    // still carry no navigation — a page asking for a password should not also
    // offer a bar full of places to go instead, and the only links each of them
    // has belong to the flow it is part of. Left unnamed on purpose: a named
    // parent with children and no default child warns at runtime.
    {
      path: '/',
      component: () => import('@/layout/AuthLayout.vue'),
      children: [
        {
          path: 'login',
          name: 'login',
          component: () => import('@/views/auth/LoginView.vue'),
          meta: { titleKey: 'auth.login.title' },
        },
        {
          path: 'register',
          name: 'register',
          component: () => import('@/views/auth/RegisterView.vue'),
          meta: { titleKey: 'auth.register.title' },
        },
        {
          path: 'forgot-password',
          name: 'forgot-password',
          component: () => import('@/views/auth/ForgotPasswordView.vue'),
          meta: { titleKey: 'auth.forgotPassword.title' },
        },
        // Both of these carry their secret in `?token=`, matching the links the
        // backend mails out. A route param would put the token in the URL a
        // breadcrumb or a referrer header could carry off.
        {
          path: 'reset-password',
          name: 'reset-password',
          component: () => import('@/views/auth/ResetPasswordView.vue'),
          meta: { titleKey: 'auth.resetPassword.title' },
        },
        {
          path: 'verify-email',
          name: 'verify-email',
          component: () => import('@/views/auth/VerifyEmailView.vue'),
          meta: { titleKey: 'auth.verifyEmail.pending.title' },
        },
        // Signed out it is one of these split screens; signed in, a card of its own.
        {
          path: 'invite/:token',
          name: 'invite-accept',
          component: () => import('@/views/events/InviteAcceptView.vue'),
          meta: { titleKey: 'duties.events.invite.signedOutTitle' },
        },
      ],
    },
    {
      path: '/app/select-event',
      name: 'select-event',
      component: () => import('@/views/events/SelectEventView.vue'),
      beforeEnter: authGuard,
      meta: { titleKey: 'duties.selectEvent.pick.title' },
    },

    // The guest pages: a shared list's public link, and the page a guest
    // manages their sign-ups on. Not under `preauth-layout`, which would give
    // them a `/de/…` twin, the sign-in header and a language switch that
    // rewrites the URL; the language follows the visitor's choice instead.
    // Parents left unnamed, as for the auth screens. No auth guard: whoever
    // opens a link has no account, or one that does not matter here.
    {
      path: '/l',
      component: () => import('@/layout/GuestLayout.vue'),
      children: [
        { path: '', redirect: { name: 'not-found' } },
        {
          path: ':code',
          name: 'shared-list-public',
          component: () => import('@/views/guest/SharedListPublicView.vue'),
          meta: { noindex: true, titleKey: 'guestSignup.page.title' },
        },
      ],
    },
    // The manage token travels in the fragment (`/guest-signup#<token>`), which
    // never reaches a server log or a referrer header.
    {
      path: '/guest-signup',
      component: () => import('@/layout/GuestLayout.vue'),
      children: [
        {
          path: '',
          name: 'guest-signup-manage',
          component: () => import('@/views/guest/GuestSignupManageView.vue'),
          meta: { noindex: true, titleKey: 'guestSignup.manage.title' },
        },
      ],
    },

    // Unknown addresses, in the guest pages' frame: it carries the name and the
    // language switch, which someone with a mistyped link needs, and nothing
    // that asks for an account. Rendered where they are instead of redirected,
    // so the address stays in the bar and can be corrected.
    {
      path: '/',
      component: () => import('@/layout/GuestLayout.vue'),
      children: [
        {
          path: '404',
          name: 'not-found',
          component: () => import('@/views/NotFoundView.vue'),
          meta: { noindex: true, titleKey: 'common.errors.notFound.subtitle' },
        },
        {
          path: ':pathMatch(.*)*',
          name: 'unknown-address',
          component: () => import('@/views/NotFoundView.vue'),
          meta: { noindex: true, titleKey: 'common.errors.notFound.subtitle' },
        },
      ],
    },
  ]
}
