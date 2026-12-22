/**
 * The superadmin's platform overview and activity pages against the real API:
 * the overview shows its key figures and the system block and asks again for
 * another period; an event the test creates turns up in the platform feed,
 * and featuring it turns up in the admin log. Other workers create events at
 * the same time, so nothing here asserts a count.
 */

import { test, expect } from '../../fixtures.js'
import { api, createEvent, deleteEvent, uniqueName } from '../../helpers/api.js'

test.describe('Platform administration – overview and activity', () => {
  test('the overview shows the key figures and switches to 30 days', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/admin')
    await expect(page.getByTestId('page-heading')).toHaveText('Platform overview')
    for (const tile of ['accounts', 'active', 'events', 'bookings', 'list-signups', 'sandboxes']) {
      await expect(page.getByTestId(`overview-kpi-${tile}`)).toBeVisible()
    }
    await expect(page.getByTestId('overview-system-version')).not.toBeEmpty()
    await expect(page.getByTestId('overview-weekly-signups')).toBeVisible()
    await expect(page.getByTestId('overview-attention')).toBeVisible()

    const thirty = page.waitForResponse(
      (r) => r.url().includes('/admin/overview') && r.url().includes('days=30') && r.ok(),
    )
    await page.getByTestId('overview-period-30').click()
    await thirty
    await expect(page).toHaveURL(/[?&]days=30/)
    await expect(page.getByTestId('overview-period-30')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('overview-kpi-accounts')).toContainText('new in 30 days')

    await page.getByTestId('overview-recent-all').click()
    await expect(page).toHaveURL(/\/app\/admin\/activity$/)
  })

  test('a new event shows in the feed, and featuring it in the admin log', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/admin/activity')
    const name = uniqueName('E2E Platform feed')
    const event = await createEvent(page, name, 'published', 'public')
    try {
      await page.reload()
      await expect(page.getByTestId('page-heading')).toHaveText('Activity & admin log')
      const feed = page.getByTestId('activity-feed')
      await expect(feed.getByTestId('activity-item').filter({ hasText: name })).toContainText(
        `Event “${name}” created`,
      )

      await api(page, 'PUT', `/admin/events/${event.id}/featured`, { is_featured: true })
      await page.reload()
      const filtered = page.waitForResponse(
        (r) => r.url().includes('/admin/audit') && r.url().includes('action=event.featured'),
      )
      await page.getByTestId('audit-action-filter').click()
      await page.getByRole('option', { name: 'Featured on the home page' }).click()
      await filtered
      const log = page.getByTestId('audit-log')
      await expect(log.getByTestId('audit-row-target').filter({ hasText: name }).first()).toHaveText(
        `Event “${name}”`,
      )
    } finally {
      await deleteEvent(page, event.id).catch(() => {})
    }
  })

  test('the jump links take you to each section', async ({ adminPage: page }) => {
    await page.goto('/app/admin/activity')
    await page.getByTestId('activity-jump-platform-activity').click()
    await expect(page.locator('#platform-activity-heading')).toBeFocused()
    await page.getByTestId('activity-jump-admin-log').click()
    await expect(page.locator('#admin-log-heading')).toBeFocused()
    await expect(page).toHaveURL(/\/app\/admin\/activity$/)
  })
})
