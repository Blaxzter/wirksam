/**
 * Every screen of the app. One entry is one screen on every device:
 *
 *   id      stable, it names the files and the board on the canvas
 *   page    canvas page (`pages.mjs`), `group` the row on it
 *   as      who is signed in: volunteer, organiser, newcomer, founder, admin; none for a visitor
 *   route   the route name in `frontend/src/router/routes.ts`
 *   path    address, or a function of the world (`world.mjs`)
 *   setup   clicks that lead to a state without an address (a dialog, a filter)
 *   full    false: only the window, for dialogs and full-height pages
 */
const tap = (page, id) => page.getByTestId(id).first().click()
const dialog = (page) => page.locator('[role=dialog]').first().waitFor()
const task = (w, i = 0) => w.tasks[i].id
const view = (name) => async (page) => {
  await tap(page, `btn-view-${name}`)
  await page.waitForTimeout(900)
}
/** The café: vouchers, a person in charge, a place on the map. */
const CAFE = 1

const PUBLIC = [
  { id: 'landing', group: 'Landing and content', title: 'Landing page', route: 'landing', path: (w) => (w.lang === 'de' ? '/de' : '/'), maxHeight: 7900 },
  ...[
    ['alternatives', 'Comparison', 'alternatives', 'alternatives'],
    ['use-case', 'Use case: club festival', 'use-cases/club-festival', 'use-case-club-festival'],
    ['features', 'Feature overview', 'features', 'features'],
    ['guides', 'Guides', 'guides', 'guides'],
    ['changelog', 'Changelog', 'changelog', 'preauth-changelog'],
  ].map(([id, title, path, route]) => ({ id, group: 'Landing and content', title, route, path: (w) => `${w.lang === 'de' ? '/de' : ''}/${path}`, maxHeight: 5000 })),
  ...[['privacy', 'Privacy'], ['terms', 'Terms'], ['impressum', 'Imprint']].map(([id, title]) => ({
    id, group: 'Legal and errors', title, route: id, path: (w) => `${w.lang === 'de' ? '/de' : ''}/${id}`,
  })),
  { id: 'not-found', group: 'Legal and errors', title: 'Page not found', route: 'not-found', path: '/404' },
].map((s) => ({ page: 'public', ...s }))

const START = [
  { id: 'login', group: 'Account', title: 'Sign in', route: 'login', path: '/login' },
  { id: 'login-error', group: 'Account', title: 'Sign in, wrong password', route: 'login', path: '/login',
    setup: async (page) => {
      await page.locator('input[type=email]').fill('miriam@example.org')
      await page.locator('input[type=password]').fill('not-the-password')
      await page.keyboard.press('Enter')
      await page.locator('[role=alert]').first().waitFor().catch(() => {})
    } },
  { id: 'register', group: 'Account', title: 'Register', route: 'register', path: '/register' },
  { id: 'forgot-password', group: 'Account', title: 'Forgot password', route: 'forgot-password', path: '/forgot-password' },
  { id: 'reset-invalid', group: 'Account', title: 'Reset link without a token', route: 'reset-password', path: '/reset-password' },
  { id: 'verify-invalid', group: 'Account', title: 'Confirmation link that expired', route: 'verify-email', path: '/verify-email?token=expired' },
  { id: 'invite', group: 'Invitation and event', title: 'Invitation, signed out', route: 'invite-accept', path: (w) => `/invite/${w.inviteToken}` },
  { id: 'invite-signed-in', group: 'Invitation and event', title: 'Invitation, signed in', route: 'invite-accept', as: 'newcomer', path: (w) => `/invite/${w.inviteToken}` },
  { id: 'invite-invalid', group: 'Invitation and event', title: 'Invitation that does not work', route: 'invite-accept', path: '/invite/not-a-real-token' },
  { id: 'select-event', group: 'Invitation and event', title: 'First sign-in, no event yet', route: 'select-event', as: 'newcomer', path: '/app/select-event?mode=onboarding' },
  { id: 'event-create', group: 'Invitation and event', title: 'Create an event', route: 'event-create', as: 'newcomer', path: '/app/events/create' },
  { id: 'first-home', group: 'Invitation and event', title: 'Home of a brand-new event', route: 'home', as: 'founder', path: '/app/home' },
  { id: 'first-tasks', group: 'Invitation and event', title: 'Tasks of a brand-new event', route: 'tasks', as: 'founder', path: '/app/tasks' },
].map((s) => ({ page: 'start', ...s }))

const VOLUNTEER = [
  { id: 'home', group: 'Every day', title: 'Home', route: 'home', path: '/app/home' },
  { id: 'tasks', group: 'Every day', title: 'Tasks', route: 'tasks', path: '/app/tasks' },
  { id: 'tasks-cards', group: 'Every day', title: 'Tasks as cards', route: 'tasks', path: '/app/tasks', setup: view('cards') },
  { id: 'tasks-calendar', group: 'Every day', title: 'Tasks in the calendar', route: 'tasks', path: '/app/tasks', setup: view('calendar') },
  { id: 'tasks-empty', group: 'Every day', title: 'Tasks, search finds nothing', route: 'tasks', path: '/app/tasks',
    setup: async (page) => {
      const search = page.getByTestId('input-search')
      if (await search.isVisible()) await search.fill('Zuckerwatte')
      await page.waitForTimeout(700)
    } },
  { id: 'task', group: 'Every day', title: 'One task', route: 'task-detail', path: (w) => `/app/tasks/${task(w, CAFE)}` },
  { id: 'shift', group: 'Every day', title: 'One shift', route: 'task-detail', full: false,
    path: (w) => { const s = w.free.find((x) => x.task_id === task(w, CAFE)) ?? w.free[0]; return `/app/tasks/${s.task_id}?shift=${s.id}` }, setup: dialog },
  { id: 'bookings', group: 'Every day', title: 'My bookings', route: 'my-bookings', path: '/app/bookings' },
  { id: 'booking', group: 'Every day', title: 'One booking', route: 'booking-detail', path: (w) => `/app/bookings/${w.bookings[0].id}` },
  { id: 'availability', group: 'Around the event', title: 'When I have time', route: 'availability', path: '/app/availability' },
  { id: 'teams', group: 'Around the event', title: 'Teams', route: 'teams', path: '/app/teams' },
  { id: 'map', group: 'Around the event', title: 'Venue map', route: 'event-map', path: '/app/map', full: false },
  { id: 'vouchers', group: 'Around the event', title: 'My vouchers', route: 'my-vouchers', path: '/app/vouchers' },
  { id: 'event-info', group: 'Around the event', title: 'The event, for its members', route: 'event-settings', path: '/app/event-settings' },
  { id: 'notifications', group: 'Around the event', title: 'Inbox', route: 'notifications', as: 'organiser', path: '/app/notifications' },
  { id: 'more', group: 'Around the event', title: 'The “More” sheet', route: 'home', path: '/app/home', full: false, devices: ['phone'], setup: async (page) => { await tap(page, 'mobile-nav-more'); await dialog(page) } },
  { id: 'settings', group: 'Account', title: 'Settings', route: 'settings', path: '/app/settings' },
  { id: 'notification-preferences', group: 'Account', title: 'What to be told about', route: 'notification-preferences', path: '/app/settings/notification-preferences' },
].map((s) => ({ page: 'volunteer', as: 'volunteer', ...s }))

/** A page of the event's own area. */
const manage = (id, title, section) => ({ id, group: 'The event', title, route: `manage-${section}`,
  path: (w) => `/app/manage/${w.eventId}${section === 'overview' ? '' : `/${section}`}` })
const ORGANISER = [
  { id: 'org-home', group: 'Tasks and shifts', title: 'Home', route: 'home', path: '/app/home' },
  { id: 'org-tasks', group: 'Tasks and shifts', title: 'Tasks', route: 'tasks', path: '/app/tasks' },
  { id: 'org-task', group: 'Tasks and shifts', title: 'One task', route: 'task-detail', path: (w) => `/app/tasks/${task(w, CAFE)}` },
  { id: 'org-shift', group: 'Tasks and shifts', title: 'Staffing a shift', route: 'task-detail', full: false,
    path: (w) => { const s = w.free.find((x) => x.task_id === task(w, CAFE)) ?? w.free[0]; return `/app/tasks/${s.task_id}?shift=${s.id}` }, setup: dialog },
  { id: 'task-shift-new', group: 'Tasks and shifts', title: 'Add a single shift', route: 'task-detail', full: false, path: (w) => `/app/tasks/${task(w)}`,
    setup: async (page) => { await tap(page, 'btn-add-shifts'); await page.locator('[data-testid^=btn-add-single-shift]').first().click(); await page.getByTestId('dialog-create-shift').waitFor() } },
  { id: 'task-delete', group: 'Tasks and shifts', title: 'Deleting a task', route: 'task-detail', full: false, path: (w) => `/app/tasks/${task(w)}`, devices: ['desktop'],
    setup: async (page) => {
      const button = page.getByTestId('btn-delete-task')
      if (!(await button.isVisible())) await page.locator('main button[aria-haspopup=menu]').last().click()
      await button.first().click()
      await page.locator('[role=alertdialog],[role=dialog]').first().waitFor()
    } },
  { id: 'task-create', group: 'Tasks and shifts', title: 'Create a task', route: 'task-create', path: '/app/tasks/create' },
  { id: 'task-edit', group: 'Tasks and shifts', title: 'Edit a task', route: 'task-edit', path: (w) => `/app/tasks/${task(w)}/edit` },
  { id: 'task-add-shifts', group: 'Tasks and shifts', title: 'Add shifts', route: 'task-add-shifts', path: (w) => `/app/tasks/${task(w)}/add-shifts` },
  manage('event-overview', 'Managing the event: overview', 'overview'),
  manage('event-people', 'People', 'people'),
  manage('event-details', 'Details', 'details'),
  manage('event-hours', 'Hours', 'hours'),
  manage('event-vouchers', 'Vouchers', 'vouchers'),
  manage('event-locations', 'Places', 'locations'),
  manage('event-map-editor', 'Map editor', 'map'),
  { id: 'events', group: 'The event', title: 'My events', route: 'my-events', path: '/app/events' },
  { id: 'event-clone', group: 'The event', title: 'Clone an event', route: 'event-clone', path: (w) => `/app/events/clone/${w.eventId}` },
  { id: 'org-teams', group: 'People and sharing', title: 'Teams', route: 'teams', path: '/app/teams' },
  { id: 'redeem', group: 'People and sharing', title: 'Redeem vouchers', route: 'voucher-redeem', path: '/app/vouchers/redeem' },
  { id: 'shared-lists', group: 'People and sharing', title: 'Shared lists', route: 'shared-lists', path: '/app/shared-lists' },
  { id: 'shared-list', group: 'People and sharing', title: 'One shared list', route: 'shared-list-detail', path: (w) => `/app/shared-lists/${w.eventId}/${w.lists[0].id}` },
  { id: 'shared-list-new', group: 'People and sharing', title: 'Share a list', route: 'shared-list-create', path: (w) => `/app/shared-lists/${w.eventId}/new` },
  { id: 'reporting', group: 'Reports and print', title: 'Reports', route: 'reporting', path: '/app/reporting' },
  { id: 'print', group: 'Reports and print', title: 'What to print', route: 'event-print', path: '/app/print' },
  { id: 'print-event', group: 'Reports and print', title: 'Printed event sheet', route: 'print-event', path: (w) => `/print/events/${w.eventId}`, devices: ['desktop'] },
  { id: 'print-task', group: 'Reports and print', title: 'Printed task sheet', route: 'print-task', path: (w) => `/print/tasks/${task(w)}`, devices: ['desktop'] },
  { id: 'print-list', group: 'Reports and print', title: 'Printed notice for a list', route: 'print-list', path: (w) => `/print/lists/${w.lists[0].id}`, devices: ['desktop'] },
  { id: 'admin-overview', group: 'The platform', title: 'Platform: overview', route: 'admin-overview', as: 'admin', path: '/app/admin' },
  { id: 'admin-events', group: 'The platform', title: 'Platform: events', route: 'admin-events', as: 'admin', path: '/app/admin/events' },
  { id: 'admin-users', group: 'The platform', title: 'Platform: users', route: 'admin-users', as: 'admin', path: '/app/admin/users' },
  { id: 'admin-activity', group: 'The platform', title: 'Platform: activity and log', route: 'admin-activity', as: 'admin', path: '/app/admin/activity' },
].map((s) => ({ page: 'organiser', as: 'organiser', ...s }))

const GUEST = [
  { id: 'list', group: 'Shared list', title: 'The list', route: 'shared-list-public', path: (w) => `/l/${w.code}` },
  { id: 'list-form', group: 'Shared list', title: 'Signing up', route: 'shared-list-public', path: (w) => `/l/${w.code}`,
    setup: async (page) => {
      await page.getByTestId('public-shift').locator('button:enabled').first().click()
      await page.getByTestId('guest-signup-form').waitFor()
    } },
  { id: 'list-manage', group: 'Shared list', title: 'My sign-ups', route: 'guest-signup-manage', path: (w) => `/guest-signup#${w.guestToken}` },
  { id: 'list-missing', group: 'Shared list', title: 'Link that leads nowhere', route: 'shared-list-public', path: '/l/doesnotexist' },
].map((s) => ({ page: 'guest', ...s }))

const DARK_OF = ['home', 'tasks', 'task', 'bookings', 'map', 'vouchers', 'org-shift', 'event-details', 'reporting', 'list', 'login', 'landing']
const LIGHT = [...PUBLIC, ...START, ...VOLUNTEER, ...ORGANISER, ...GUEST]
const DARK = DARK_OF.map((id) => {
  const screen = LIGHT.find((s) => s.id === id)
  return { ...screen, id: `${id}-dark`, page: 'dark', theme: 'dark', group: ['landing', 'login', 'list'].includes(id) ? 'Outside' : 'Signed in' }
})

export const SCREENS = [...LIGHT, ...DARK]
