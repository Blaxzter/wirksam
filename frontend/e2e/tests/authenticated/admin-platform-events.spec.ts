/**
 * The superadmin's "All events" page against the real API, on events the test
 * creates itself (never the worker event): find one by name, feature it and
 * take it off again, hand it to another account after confirming with reason
 * and password, and delete it the same way. A wrong password is shown in the
 * dialog and changes nothing. Other workers create events at the same time,
 * so nothing here asserts a count.
 */
import type { Page } from '@playwright/test'

import { E2E_ADMIN_PASSWORD, expect, test } from '../../fixtures.js'
import { createEvent, deleteEvent, uniqueName } from '../../helpers/api.js'
import { confirmCritical } from '../../helpers/ui.js'

async function findRow(page: Page, name: string, id: string) {
  const listed = page.waitForResponse(
    (r) => r.url().includes('/admin/events?') && r.url().includes('q=') && r.ok(),
  )
  await page.getByTestId('platform-events-search').fill(name)
  await listed
  const row = page.getByTestId(`platform-event-row-${id}`)
  await expect(row).toBeVisible()
  return row
}

async function openMenu(page: Page, row: ReturnType<Page['getByTestId']>) {
  await row.getByTestId('platform-event-actions').click()
  return page.getByRole('menu')
}

test.describe('Platform administration – all events', () => {
  test('feature an event, hand it to someone else, then delete it', async ({
    adminPage: page,
    disposableUser,
  }) => {
    const name = uniqueName('E2E Platform events')
    const event = await createEvent(page, name, 'published', 'public')
    try {
      await page.goto('/app/admin/events')
      await expect(page.getByTestId('page-heading')).toHaveText('All events')
      const row = await findRow(page, name, event.id)
      await expect(row.getByTestId('platform-event-time-status')).toContainText('upcoming')

      // Feature it, then take it off the home page again.
      let menu = await openMenu(page, row)
      const featured = page.waitForResponse(
        (r) => r.url().includes(`/admin/events/${event.id}/featured`) && r.ok(),
      )
      await menu.getByTestId('platform-event-feature').click()
      await featured
      await expect(row.getByTestId('platform-event-featured')).toBeVisible()

      menu = await openMenu(page, row)
      await expect(menu.getByTestId('platform-event-feature')).toContainText(
        'Stop featuring on the home page',
      )
      const unfeatured = page.waitForResponse(
        (r) => r.url().includes(`/admin/events/${event.id}/featured`) && r.ok(),
      )
      await menu.getByTestId('platform-event-feature').click()
      await unfeatured
      await expect(row.getByTestId('platform-event-featured')).toHaveCount(0)

      // Hand it over to the disposable account, found by its address.
      menu = await openMenu(page, row)
      await menu.getByTestId('platform-event-assign-owner').click()
      const dialog = page.getByRole('dialog')
      const found = page.waitForResponse(
        (r) => r.url().includes(`/admin/events/${event.id}/owner-candidates`) && r.ok(),
      )
      await dialog.getByTestId('assign-owner-search').fill(disposableUser.email)
      await found
      await dialog
        .getByTestId('assign-owner-candidate')
        .filter({ hasText: disposableUser.email })
        .click()
      await dialog.getByTestId('assign-owner-next').click()
      const assigned = page.waitForResponse(
        (r) =>
          r.url().includes(`/admin/events/${event.id}/owner`) && r.request().method() === 'POST',
      )
      await confirmCritical(page, { reason: 'E2E: handing over', password: E2E_ADMIN_PASSWORD })
      expect((await assigned).status()).toBe(200)
      await expect(dialog).toBeHidden()
      const label = `${disposableUser.name[0]}. ${disposableUser.name.split(' ').at(-1)}`
      await expect(row.getByTestId('platform-event-owner')).toHaveText(label)

      // Delete it: a wrong password first, shown in the dialog, then the right one.
      menu = await openMenu(page, row)
      await menu.getByTestId('platform-event-delete').click()
      const confirm = page.getByTestId('critical-confirm-dialog')
      await expect(confirm).toContainText(`“${name}” will be deleted.`)
      const refused = page.waitForResponse(
        (r) => r.url().includes(`/admin/events/${event.id}`) && r.request().method() === 'DELETE',
      )
      await confirmCritical(page, { reason: 'E2E: cleaning up', password: 'not-the-password' })
      expect((await refused).status()).toBe(403)
      await expect(confirm.getByTestId('critical-confirm-password-error')).toBeVisible()
      await expect(confirm.getByTestId('critical-confirm-password')).toHaveValue('')

      const deleted = page.waitForResponse(
        (r) => r.url().includes(`/admin/events/${event.id}`) && r.request().method() === 'DELETE',
      )
      await confirm.getByTestId('critical-confirm-password').fill(E2E_ADMIN_PASSWORD)
      await confirm.getByTestId('critical-confirm-submit').click()
      const answer = await deleted
      expect(answer.status()).toBe(204)
      // The reason and password travelled in the body of the DELETE.
      expect(answer.request().postDataJSON()).toEqual({
        reason: 'E2E: cleaning up',
        password: E2E_ADMIN_PASSWORD,
      })
      await expect(confirm).toBeHidden()
      await expect(page.getByTestId(`platform-event-row-${event.id}`)).toHaveCount(0)
      await expect(page.getByTestId('platform-events-empty')).toContainText(
        `Nothing found for “${name}”`,
      )
    } finally {
      await deleteEvent(page, event.id).catch(() => {})
    }
  })

  test('a private event cannot be featured, and the overview link opens on events without an owner', async ({
    adminPage: page,
  }) => {
    const name = uniqueName('E2E Platform private')
    const event = await createEvent(page, name, 'published', 'private')
    try {
      await page.goto('/app/admin/events')
      const row = await findRow(page, name, event.id)
      const menu = await openMenu(page, row)
      const feature = menu.getByTestId('platform-event-feature')
      await expect(feature).toHaveAttribute('aria-disabled', 'true')
      await expect(feature).toContainText('Only possible for public events')
      await page.keyboard.press('Escape')

      await page.goto('/app/admin/events?filter=no_owner')
      await expect(page.getByTestId('platform-events-filter-no_owner')).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    } finally {
      await deleteEvent(page, event.id).catch(() => {})
    }
  })
})
