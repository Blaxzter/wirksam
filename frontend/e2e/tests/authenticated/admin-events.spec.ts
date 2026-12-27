/**
 * E2E tests for the My events page (/app/events): the events someone runs or
 * takes part in, a superadmin included. Every event of the platform is the
 * platform area's list (admin-platform-events.spec.ts), the picker is
 * /app/select-event (select-event.spec.ts).
 */
import { E2E_ADMIN_PASSWORD, expect, test } from '../../fixtures.js'
import {
  type EventRead,
  addMember,
  apiStatus,
  createEvent,
  deleteEvent,
  futureDate,
  setSelectedEvent,
  uniqueName,
} from '../../helpers/api.js'
import { confirmCritical, pickDate } from '../../helpers/ui.js'

// ── navigation ────────────────────────────────────────────────────────────────

test.describe('Admin Events – navigation', () => {
  test('sidebar shows My events link (admin)', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-my-events')).toBeVisible()
  })

  test('clicking sidebar link navigates to /app/events', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await page.getByTestId('sidebar-link-my-events').click()
    await expect(page).toHaveURL(/\/app\/events$/)
    await expect(page.getByTestId('page-heading')).toHaveText('My events')
  })

  test('direct navigation to /app/events works', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    await expect(page).toHaveURL(/\/app\/events$/)
    await expect(page.getByTestId('page-heading')).toBeVisible()
  })

  test('member is redirected home from /app/events', async ({ memberPage: member }) => {
    await member.goto('/app/events')
    // The page is for people who run an event; a plain participant runs none,
    // so the router sends them home.
    await expect(member).toHaveURL(/\/app\/home/)
  })
})

// ── list view ─────────────────────────────────────────────────────────────────

test.describe('Admin Events – list view', () => {
  let event: EventRead
  const eventName = uniqueName('E2E Admin List')

  test.beforeEach(async ({ adminPage: page }) => {
    event = await createEvent(page, eventName)
  })

  test.afterEach(async () => {
    await deleteEvent(event.id).catch(() => {})
  })

  test('shows heading and search input', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    await expect(page.getByTestId('input-search')).toBeVisible()
  })

  test('created event appears as a table row', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    const row = page.getByTestId('admin-event-row').filter({ hasText: event.name })
    await expect(row).toBeVisible()
  })

  test('row exposes edit and delete actions', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    const row = page.getByTestId('admin-event-row').filter({ hasText: event.name })
    await expect(row.getByTestId('btn-edit-event')).toBeVisible()
    await expect(row.getByTestId('btn-delete-event')).toBeVisible()
    // Featuring an event belongs to the platform area's list.
    await expect(row.getByTestId('btn-toggle-featured')).toHaveCount(0)
  })

  test('search filters the list by name', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    const searchInput = page.getByTestId('input-search')
    const row = page.getByTestId('admin-event-row').filter({ hasText: event.name })

    await searchInput.fill(event.name)
    await expect(row).toBeVisible()

    await searchInput.fill('zzzzunlikelymatch')
    await expect(row).toBeHidden()
  })

  test('clicking edit opens the event’s own area', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    const row = page.getByTestId('admin-event-row').filter({ hasText: event.name })
    await row.getByTestId('btn-edit-event').click()
    await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}$`))
    await expect(page.getByTestId('manage-overview')).toBeVisible()
  })

  test('an event one only helps in can be looked at, not run', async ({
    adminPage: page,
    disposablePage,
    disposableUser,
  }) => {
    // They run one event of their own, and help in the worker's.
    const own = await createEvent(disposablePage, uniqueName('E2E Own'))
    try {
      await addMember(page, disposablePage, event.id, disposableUser.email)
      await disposablePage.goto('/app/events')
      const ownRow = disposablePage.getByTestId('admin-event-row').filter({ hasText: own.name })
      await expect(ownRow.getByTestId('btn-edit-event')).toBeVisible()
      const row = disposablePage.getByTestId('admin-event-row').filter({ hasText: event.name })
      await expect(row.getByTestId('btn-edit-event')).toHaveCount(0)
      await expect(row.getByTestId('btn-delete-event')).toHaveCount(0)
      await row.getByTestId('btn-show-event').click()
      await expect(disposablePage).toHaveURL(new RegExp(`/app/event-settings/${event.id}$`))
    } finally {
      await deleteEvent(own.id).catch(() => {})
    }
  })

  test('a superadmin finds only their own events here, and the way to all of them', async ({
    adminPage: page,
    disposablePage,
  }) => {
    const foreign = await createEvent(disposablePage, uniqueName('E2E Admin List Foreign'))
    try {
      await page.goto('/app/events')
      await page.getByTestId('input-search').fill(event.name)
      const rows = page.getByTestId('admin-event-row')
      await expect(rows.filter({ hasText: event.name })).toBeVisible()

      const searched = page.waitForResponse(
        (r) => new URL(r.url()).searchParams.get('search') === foreign.name && r.ok(),
      )
      await page.getByTestId('input-search').fill(foreign.name)
      await searched
      await expect(rows).toHaveCount(0)

      await page.getByTestId('link-platform-events').click()
      await expect(page).toHaveURL(/\/app\/admin\/events$/)
    } finally {
      await deleteEvent(foreign.id).catch(() => {})
    }
  })
})

// ── create & delete ───────────────────────────────────────────────────────────

test.describe('Admin Events – create & delete', () => {
  test('Create button is visible for admin', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    await expect(page.getByTestId('btn-create-event')).toBeVisible()
  })

  test('create button opens the create event page', async ({ adminPage: page }) => {
    await page.goto('/app/events')
    await page.getByTestId('btn-create-event').click()

    await expect(page).toHaveURL(/\/app\/events\/create/)
    await expect(page.getByTestId('input-event-name')).toBeVisible()
    // Nothing filled in yet: pressing it says what is missing and creates nothing.
    await page.getByTestId('btn-submit-create-event').click()
    await expect(page.locator('#event-name-error')).toBeVisible()
    await expect(page.locator('#event-start-date-error')).toBeVisible()
    await expect(page.getByTestId('input-event-name')).toBeFocused()

    await page.getByTestId('btn-cancel-create-event').click()
    await expect(page).toHaveURL(/\/app\/events$/)
  })

  test('admin can create an event from the create page', async ({
    adminPage: page,
    workerEvent,
  }) => {
    const name = uniqueName('E2E Created From View')
    await page.goto('/app/events/create')

    await page.getByTestId('input-event-name').fill(name)
    await pickDate(page.getByTestId('picker-start-date').getByRole('button'), futureDate(30))
    await pickDate(page.getByTestId('picker-end-date').getByRole('button'), futureDate(34))

    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/events/') && r.request().method() === 'POST',
      ),
      page.getByTestId('btn-submit-create-event').click(),
    ])
    const created = (await response.json()) as EventRead

    // Lands in the new event's area, with what is still to set up.
    await expect(page).toHaveURL(new RegExp(`/app/manage/${created.id}$`))
    await expect(page.getByTestId('area-sidebar')).toContainText(name)
    await expect(page.getByTestId('overview-step-task')).toHaveAttribute('data-done', 'false')

    // The list has it too.
    await page.goto('/app/events')
    await page.getByTestId('input-search').fill(name)
    const row = page.getByTestId('admin-event-row').filter({ hasText: name })
    // It is the event the app shows now.
    await expect(row.getByTestId('badge-current-event')).toBeVisible()

    await deleteEvent(created.id).catch(() => {})
    await setSelectedEvent(page, workerEvent.id)
  })

  test('admin can delete an event via trash icon', async ({ adminPage: page }) => {
    const deleteName = uniqueName('E2E Admin Delete')
    const created = await createEvent(page, deleteName)

    await page.goto('/app/events')
    // Active list is paginated (PAGE_SIZE=4); search to scope reliably.
    await page.getByTestId('input-search').fill(deleteName)
    const row = page.getByTestId('admin-event-row').filter({ hasText: deleteName })
    await expect(row).toBeVisible()

    await row.getByTestId('btn-delete-event').click()

    // The question names the event.
    await expect(page.getByRole('dialog')).toContainText(deleteName)
    await page.getByTestId('btn-dialog-confirm').click()

    await expect(row).toBeHidden()
    // Double-confirm via API
    await deleteEvent(created.id).catch(() => {})
  })

  test('a superadmin deletes someone else’s event only with a reason and the password', async ({
    adminPage: page,
    adminUser,
    disposablePage,
  }) => {
    const name = uniqueName('E2E Admin Delete Foreign')
    const created = await createEvent(disposablePage, name)
    // Without being in it, they would only find it in the platform area.
    await addMember(disposablePage, page, created.id, adminUser.email, 'admin')
    try {
      // The owner's route refuses the platform role outright.
      expect(await apiStatus(page, 'DELETE', `/events/${created.id}`)).toBe(403)

      await page.goto('/app/events')
      await page.getByTestId('input-search').fill(name)
      const row = page.getByTestId('admin-event-row').filter({ hasText: name })
      await row.getByTestId('btn-delete-event').click()

      const confirm = page.getByTestId('critical-confirm-dialog')
      await expect(confirm).toContainText(`“${name}” will be deleted.`)
      const deleted = page.waitForResponse(
        (r) => r.url().includes(`/admin/events/${created.id}`) && r.request().method() === 'DELETE',
      )
      await confirmCritical(page, { reason: 'E2E: not mine', password: E2E_ADMIN_PASSWORD })
      expect((await deleted).status()).toBe(204)
      await expect(confirm).toBeHidden()
      await expect(row).toBeHidden()
    } finally {
      await deleteEvent(created.id).catch(() => {})
    }
  })
})
