/**
 * The ways people take through the app, as the map on the canvas draws them: who, what they want, and
 * the screens in order. `device` is the one that person mostly uses.
 */
export const FLOWS = [
  { id: 'visitor', who: 'Visitor', goal: 'Is this something for our festival?', device: 'desktop', screens: ['landing', 'features', 'use-case', 'alternatives', 'guides', 'register'] },
  { id: 'invited', who: 'Someone with an invitation', goal: 'Get from the link into the event', device: 'phone', screens: ['invite', 'register', 'invite-signed-in', 'home', 'availability'] },
  { id: 'volunteer', who: 'Volunteer', goal: 'Find a shift, book it, know when to be where', device: 'phone', screens: ['login', 'home', 'tasks', 'task', 'shift', 'bookings', 'booking', 'map'] },
  { id: 'helper-life', who: 'Volunteer', goal: 'Join a team, spend vouchers, set up reminders', device: 'phone', screens: ['more', 'teams', 'vouchers', 'notifications', 'settings', 'notification-preferences'] },
  { id: 'first-event', who: 'First-time organiser', goal: 'From nothing to an event people can join', device: 'desktop', screens: ['select-event', 'event-create', 'first-home', 'event-details', 'event-people', 'event-locations', 'event-map-editor'] },
  { id: 'rota', who: 'Shift coordinator', goal: 'Build the rota and close the gaps', device: 'desktop', screens: ['org-home', 'org-tasks', 'tasks-calendar', 'task-create', 'org-task', 'org-shift', 'task-add-shifts', 'task-edit', 'reporting'] },
  { id: 'sharing', who: 'Organiser', goal: 'Let people sign up without an account', device: 'desktop', screens: ['shared-lists', 'shared-list-new', 'shared-list', 'print', 'print-list'] },
  { id: 'guest', who: 'Guest without an account', goal: 'Sign up from a link in a group chat', device: 'phone', screens: ['list', 'list-form', 'list-manage'] },
  { id: 'next-year', who: 'Organiser', goal: 'After the event: vouchers, numbers, next year', device: 'desktop', screens: ['redeem', 'event-vouchers', 'reporting', 'events', 'event-clone'] },
]
