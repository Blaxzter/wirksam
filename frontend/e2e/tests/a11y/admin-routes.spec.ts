/**
 * Accessibility scans of every major route an admin can reach.
 *
 * One scan per route: axe only sees the DOM that is actually rendered, so a
 * dashboard scan says nothing about the task wizard. Each test waits for a
 * stable element first — scanning a half-rendered page produces findings that
 * disappear on the next run.
 */
import { expect, test } from '../../fixtures.js'
import { expectNoA11yViolations } from '../../helpers/a11y.js'
import {
  type EventRead,
  type TaskWithShifts,
  addMember,
  api,
  createEvent,
  createSharedList,
  createTaskWithShifts,
  deleteEvent,
  deleteTask,
  uniqueName,
} from '../../helpers/api.js'
import { removeSharedListEvent, seedSharedListEvent } from '../../helpers/shared-list-seed.js'

test.describe('a11y – admin routes', () => {
  test('dashboard', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    // The greeting renders before the cards; scanning then would scan the
    // skeleton. The next-shift card (or its empty state) only comes with the
    // rest of the cards.
    await expect(page.getByTestId(/^dashboard-(next-shift|empty-plan)$/)).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin dashboard (/app/home)' })
  })

  test('tasks list', async ({ adminPage: page }) => {
    await page.goto('/app/tasks')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin tasks list (/app/tasks)' })
  })

  test('task create wizard', async ({ adminPage: page }) => {
    await page.goto('/app/tasks/create')
    await expect(page.getByTestId('section-task-details')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin task create (/app/tasks/create)' })
  })

  test('events list', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    await expect(page.getByTestId('input-search')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin events list (/app/events)' })
  })

  test('time zone picker', async ({ adminPage: page }) => {
    await page.goto('/app/events/create')
    await page.getByTestId('timezone-picker').click()
    await expect(page.getByTestId('timezone-picker-input')).toBeFocused()
    await expectNoA11yViolations(page, { label: 'time zone picker (/app/events/create)' })
  })

  test('event picker', async ({ adminPage: page }) => {
    await page.goto('/app/select-event?mode=switch')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin event picker (/app/select-event)' })
  })

  test('my bookings', async ({ adminPage: page }) => {
    await page.goto('/app/bookings')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin bookings (/app/bookings)' })
  })

  test('availability', async ({ adminPage: page }) => {
    await page.goto('/app/availability')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin availability (/app/availability)' })
  })

  test('settings', async ({ adminPage: page }) => {
    await page.goto('/app/settings')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin settings (/app/settings)' })
  })

  test('platform events, with a row menu and the owner dialog open', async ({
    adminPage: page,
  }) => {
    const name = uniqueName('A11y platform events')
    const event = await createEvent(page, name, 'published', 'public')
    try {
      await page.goto('/app/admin/events')
      const listed = page.waitForResponse(
        (r) => r.url().includes('/admin/events?') && r.url().includes('q=') && r.ok(),
      )
      await page.getByTestId('platform-events-search').getByRole('searchbox').fill(name)
      await listed
      const row = page.getByTestId(`platform-event-row-${event.id}`)
      await expect(row).toBeVisible()
      await expectNoA11yViolations(page, { label: 'platform events (/app/admin/events)' })

      await row.getByTestId('platform-event-actions').click()
      // The page itself was scanned above; while the menu is open the rest of
      // the page is hidden from assistive tech, so look at the menu alone, once
      // it has faded in (`settleOverlays` waits for dialogs, not menus).
      const menu = page.getByRole('menu')
      await expect(menu).toHaveCSS('opacity', '1')
      await expectNoA11yViolations(page, {
        include: '[role="menu"]',
        label: 'platform events row menu',
      })

      await page.getByTestId('platform-event-assign-owner').click()
      await expect(page.getByTestId('assign-owner-search')).toBeVisible()
      await expectNoA11yViolations(page, { label: 'platform events owner dialog' })
    } finally {
      await deleteEvent(event.id).catch(() => {})
    }
  })
})

// Both admin areas have frames of their own, the event's in a colour somebody
// picked and the platform's dark in either theme, so each page is scanned twice.
const COLOR_SCHEMES = ['light', 'dark'] as const

test.describe('a11y – event area', () => {
  let event: EventRead

  test.beforeEach(async ({ adminPage: page }) => {
    event = await createEvent(page, uniqueName('E2E a11y Area'), 'published', 'private')
    await api(page, 'PATCH', `/events/${event.id}`, { primary_color: 'violet' })
  })

  test.afterEach(async () => {
    await deleteEvent(event.id).catch(() => {})
  })

  for (const [section, ready] of [
    ['', 'manage-overview'],
    ['/people', 'event-member-row'],
    ['/details', 'btn-save-event'],
    ['/hours', 'manage-section-hours'],
    ['/locations', 'manage-section-locations'],
    ['/map', 'map-editor-empty'],
  ] as const) {
    for (const colorScheme of COLOR_SCHEMES) {
      test(`${section || 'overview'}, ${colorScheme}`, async ({ adminPage: page }) => {
        await page.emulateMedia({ colorScheme })
        await page.goto(`/app/manage/${event.id}${section}`)
        await expect(page.getByTestId(ready)).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('data-event-primary', 'violet')
        await expectNoA11yViolations(page, {
          label: `event area (/app/manage/:id${section}), ${colorScheme}`,
        })
      })
    }
  }
})

test.describe('a11y – platform area', () => {
  for (const colorScheme of COLOR_SCHEMES) {
    test(`overview, ${colorScheme}`, async ({ adminPage: page }) => {
      await page.emulateMedia({ colorScheme })
      await page.goto('/app/admin')
      await expect(page.getByTestId('overview-system')).toBeVisible()
      await expect(page.getByTestId('overview-content')).toHaveAttribute('aria-busy', 'false')
      await expectNoA11yViolations(page, {
        label: `platform overview (/app/admin), ${colorScheme}`,
      })
    })

    test(`users, ${colorScheme}`, async ({ adminPage: page }) => {
      await page.emulateMedia({ colorScheme })
      await page.goto('/app/admin/users')
      await expect(page.getByTestId('users-table')).toBeVisible()
      await expectNoA11yViolations(page, {
        label: `platform users (/app/admin/users), ${colorScheme}`,
      })
    })

    test(`activity and log, ${colorScheme}`, async ({ adminPage: page }) => {
      await page.emulateMedia({ colorScheme })
      await page.goto('/app/admin/activity')
      await expect(page.getByTestId('audit-log').getByRole('heading', { level: 2 })).toBeVisible()
      // Both halves load on their own; scan once neither shows its skeleton.
      await expect(
        page.getByTestId('audit-log-table').or(page.getByTestId('audit-log-empty')),
      ).toBeVisible()
      await expect(
        page.getByTestId('activity-item').first().or(page.getByTestId('activity-feed-empty')),
      ).toBeVisible()
      await expectNoA11yViolations(page, {
        label: `platform activity (/app/admin/activity), ${colorScheme}`,
      })
    })
  }

  // In light the list is scanned with its row menu, above.
  test('events, dark', async ({ adminPage: page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/app/admin/events')
    await expect(page.getByTestId('platform-events-table')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'platform events (/app/admin/events), dark' })
  })
})

// The Teams page with something on it: a team with a requirement and a waiting
// request, then the review dialog. Its own event, so the worker event never
// gains a team (that would add a sidebar entry to every later scan).
test.describe('a11y – admin teams', () => {
  test('teams page and the review dialog', async ({
    adminPage: page,
    disposablePage,
    disposableUser,
  }) => {
    const event = await createEvent(page, uniqueName('E2E a11y Teams'), 'published', 'private')
    try {
      const team = await api<{ id: string }>(page, 'POST', `/events/${event.id}/teams`, {
        name: uniqueName('First aid'),
        requirements: [{ label: 'First aid course', ask_issue_date: true, valid_for_years: 2 }],
      })
      await addMember(page, disposablePage, event.id, disposableUser.email)
      await api(disposablePage, 'POST', `/events/${event.id}/teams/${team.id}/join`, {
        message: 'I did the course last spring.',
      })

      await page.goto(`/app/teams/${event.id}`)
      await expect(page.getByTestId('team-requests')).toBeVisible()
      await expectNoA11yViolations(page, { label: 'admin teams (/app/teams/:id)' })

      await page.locator('[data-testid^="btn-review-team-request-"]').click()
      await expect(page.getByTestId('team-review-dialog')).toBeVisible()
      await expectNoA11yViolations(page, { label: 'team review dialog' })
    } finally {
      await deleteEvent(event.id).catch(() => {})
    }
  })
})

// The event area's Vouchers page: the voucher rules and who has how many.
// Its own event with a task that earns vouchers and one that takes them, so
// the worker event never gains a voucher entry in the navigation.
test.describe('a11y – admin event vouchers', () => {
  test('voucher rules and overview', async ({ adminPage: page }) => {
    const event = await createEvent(page, uniqueName('E2E a11y Vouchers'), 'published', 'private')
    const tasks: string[] = []
    try {
      for (const [name, body] of [
        ['E2E Bar', { vouchers_per_shift: 2 }],
        ['E2E Food stand', { is_voucher_point: true }],
      ] as const) {
        const { task } = await createTaskWithShifts(page, {
          name: uniqueName(name),
          eventId: event.id,
          status: 'published',
          startDate: event.start_date,
          endDate: event.start_date,
        })
        tasks.push(task.id)
        await api(page, 'PATCH', `/tasks/${task.id}`, body)
      }

      await page.goto(`/app/manage/${event.id}/vouchers`)
      await expect(page.getByTestId('section-event-voucher-rules')).toBeVisible()
      await expect(page.getByTestId('section-event-vouchers')).toBeVisible()
      await expectNoA11yViolations(page, {
        label: 'admin event vouchers (/app/manage/:id/vouchers)',
      })
    } finally {
      for (const id of tasks) await deleteTask(page, id).catch(() => {})
      await deleteEvent(event.id).catch(() => {})
    }
  })
})

// Shared lists: the page with a list on it, and that list's details. Its own
// event, so the worker event never gains a list.
test.describe('a11y – admin shared lists', () => {
  test('the lists table and a list’s page', async ({ adminPage: page, adminUser }) => {
    const seeded = await seedSharedListEvent(page, 'E2E a11y Lists')
    try {
      const list = await createSharedList(adminUser.email, seeded.event.id, {
        title: 'Kuchenbuffet',
        task_ids: [seeded.tasks[0].task.id],
      })

      await page.goto(`/app/shared-lists/${seeded.event.id}`)
      await expect(page.getByTestId('shared-lists-table')).toBeVisible()
      await expectNoA11yViolations(page, { label: 'admin shared lists (/app/shared-lists/:id)' })

      await page.getByTestId(`shared-list-row-${list.id}`).getByTestId('shared-list-title').click()
      await expect(page.getByTestId('shared-list-signups')).toBeVisible()
      await expectNoA11yViolations(page, { label: 'a shared list’s page' })
    } finally {
      await removeSharedListEvent(page, seeded)
    }
  })

  test('a list’s notice to print', async ({ adminPage: page, adminUser }) => {
    const seeded = await seedSharedListEvent(page, 'E2E a11y Notice', ['Kuchen', 'Kasse'])
    try {
      const list = await createSharedList(adminUser.email, seeded.event.id, {
        title: 'Basar-Aushang',
        intro: 'Trag dich ein! Danke.',
        task_ids: seeded.tasks.map((t) => t.task.id),
      })

      await page.goto(`/print/lists/${list.id}`)
      await expect(page.getByTestId('print-qr').getByRole('img')).toBeVisible()
      await expect(page.getByTestId('print-shift-free').first()).toBeVisible()
      await expectNoA11yViolations(page, { label: 'shared list notice (/print/lists/:id)' })
    } finally {
      await removeSharedListEvent(page, seeded)
    }
  })
})

// ── Routes that need a task to exist ─────────────────────────────────────────

test.describe('a11y – admin task detail', () => {
  let created: TaskWithShifts

  test.beforeEach(async ({ adminPage: page }) => {
    await page.goto('/app/tasks')
    created = await createTaskWithShifts(page, {
      name: uniqueName('E2E A11y Task'),
      description: 'Fixture for the accessibility scan',
      location: 'Main Hall',
      category: 'Sound',
      status: 'published',
      startTime: '10:00',
      endTime: '12:00',
      slotDuration: 60,
      peoplePerShift: 3,
    })
  })

  test.afterEach(async ({ adminPage: page }) => {
    await deleteTask(page, created.task.id).catch(() => {})
  })

  test('task detail', async ({ adminPage: page }) => {
    await page.goto(`/app/tasks/${created.task.id}`)
    await expect(page.getByTestId('page-heading')).toContainText(created.task.name)
    await expect(page.getByTestId('section-shifts')).toBeVisible()
    await expectNoA11yViolations(page, { label: 'admin task detail (/app/tasks/:id)' })
  })
})
