/**
 * E2E tests for the destructive account flows (issue #136).
 *
 * Every test here mutates or removes the account it runs as, so they all use
 * the test-scoped `disposableUser` / `disposablePage` fixtures. The
 * worker-scoped `adminUser` / `memberUser` / `workerEvent` are shared by every
 * test the worker runs and must never be the target of a destructive action.
 */
import type { Locator, Page } from '@playwright/test'

import { E2E_ADMIN_PASSWORD, expect, serverApiRaw, test } from '../../fixtures.js'
import { confirmCritical } from '../../helpers/ui.js'

/**
 * The fixtures pin the UI locale to English (localStorage `locale` plus the
 * seeded `preferred_language`), so matching the row menu and the status badge
 * by their English label is deterministic. Keys live in
 * `src/locales/en/admin.json` under `users.*`.
 */
const MENU = {
  activate: 'Activate',
  deactivate: 'Deactivate',
  makeAdmin: 'Make Admin',
  removeAdmin: 'Remove Admin',
  delete: 'Delete User',
} as const

const STATUS = {
  active: 'Active',
  suspended: 'Suspended',
} as const

/** `src/locales/en/user.json` → `settings.deleteAccount.*` */
const DELETE_ACCOUNT = {
  trigger: 'Delete My Account',
  confirm: 'Yes, delete my account',
} as const

/**
 * Why the two tests that take a role or the account away and give it back are
 * marked slow. They drive two people in two browser contexts through five full
 * page loads (both fixtures, the admin screen, and two loads for the person to
 * pick up the change), and with a dozen local workers sharing the Docker
 * stack's Vite dev server each load takes seconds: 26–30 s in full runs, which
 * timed out at the default 30 s, and still 20–25 s with every load they can do
 * without taken out (`--repeat-each=10`, 12 workers).
 */
const TWO_PEOPLE_SLOW = 'two people through five full page loads'

/**
 * Open the admin users page and narrow the table down to one user's row.
 *
 * Once only per test: the page stays on that row, and the row follows each
 * change in place. See `TWO_PEOPLE_SLOW` for why every page load counts.
 */
async function findUserRow(page: Page, email: string): Promise<Locator> {
  await page.goto('/app/admin/users')
  const table = page.getByTestId('users-table')
  await expect(table).toBeVisible()
  await page.getByTestId('users-search').fill(email)
  const row = table.getByRole('row').filter({ hasText: email })
  await expect(row).toBeVisible()
  return row
}

/** Click one entry of the ⋮ actions menu on a users-table row. */
async function runRowAction(page: Page, row: Locator, item: string): Promise<void> {
  // The row's only button is the dropdown trigger; the menu itself is portalled
  // to the document body, so it is looked up from the page rather than the row.
  await row.getByRole('button').click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

/**
 * A row action that is critical (deactivate, activate, the admin role): it
 * opens the password confirmation, which the header bypass always shows with
 * the password field, since there is no session to hold a grace.
 */
async function runCriticalRowAction(page: Page, row: Locator, item: string): Promise<void> {
  await runRowAction(page, row, item)
  await confirmCritical(page, { reason: `E2E: ${item}`, password: E2E_ADMIN_PASSWORD })
  await expect(page.getByTestId('critical-confirm-dialog')).toBeHidden()
}

/** The account menu, opened: the platform area is entered there. */
async function openAccountMenu(page: Page): Promise<Locator> {
  await page.getByTestId('nav-user-menu').click()
  // An entry everybody has, so a missing one below is missing and not late.
  await expect(page.getByTestId('nav-user-settings')).toBeVisible()
  return page.getByRole('menu')
}

test.describe('Destructive – account self-deletion', () => {
  test('a user deletes their own account and loses access', async ({
    adminUser,
    disposablePage,
    disposableUser,
  }) => {
    await disposablePage.goto('/app/settings/dataPrivacy')
    const section = disposablePage.getByTestId('section-dataPrivacy')
    await expect(section).toBeVisible()

    await section.getByRole('button', { name: DELETE_ACCOUNT.trigger }).click()
    const dialog = disposablePage.getByRole('dialog')
    await expect(dialog).toBeVisible()

    // The confirmation word is translated, and the input's placeholder *is*
    // that word — read it back instead of hard-coding "DELETE".
    const confirmInput = dialog.getByRole('textbox')
    const confirmWord = (await confirmInput.getAttribute('placeholder')) ?? ''
    await confirmInput.fill(confirmWord)
    await dialog.getByRole('button', { name: DELETE_ACCOUNT.confirm }).click()

    // The record is gone: an admin lookup 404s.
    await expect
      .poll(
        async () => {
          const res = await serverApiRaw('GET', `/users/${disposableUser.id}`, adminUser.email)
          return res.status
        },
        { message: 'admin lookup of the deleted account should 404' },
      )
      .toBe(404)

    // The identity is dead too — it no longer resolves to a user. `/users/me`
    // is a plain read now; the account that used to be created on first sight
    // of an unknown caller no longer is.
    const profile = await serverApiRaw('GET', '/users/me', disposableUser.email)
    expect(profile.status).toBe(401)

    // And the SPA can no longer reach an authenticated page.
    await disposablePage.goto('/app/home')
    await expect(disposablePage).not.toHaveURL(/\/app\/home/)
  })
})

test.describe('Destructive – deactivate and reactivate', () => {
  test('deactivating blocks a user and reactivating restores access', async ({
    adminPage,
    disposablePage,
    disposableUser,
  }) => {
    test.slow(true, TWO_PEOPLE_SLOW)
    // Baseline: the account works.
    await expect(disposablePage).toHaveURL(/\/app\/home/)

    const row = await findUserRow(adminPage, disposableUser.email)
    await expect(row).toContainText(STATUS.active)
    await runCriticalRowAction(adminPage, row, MENU.deactivate)
    await expect(row).toContainText(STATUS.suspended)

    // The blocked user is bounced to the suspended-account screen…
    await disposablePage.goto('/app/home')
    await expect(disposablePage).toHaveURL(/\/account-suspended/)

    // …and endpoints that require an active account reject them.
    const blocked = await serverApiRaw('GET', '/users/me/export', disposableUser.email)
    expect(blocked.status).toBe(403)

    await runCriticalRowAction(adminPage, row, MENU.activate)
    await expect(row).toContainText(STATUS.active)

    await disposablePage.goto('/app/home')
    await expect(disposablePage).toHaveURL(/\/app\/home/)
    await expect(disposablePage.getByTestId('page-heading')).toBeVisible()

    const restored = await serverApiRaw('GET', '/users/me/export', disposableUser.email)
    expect(restored.status).toBe(200)
  })
})

test.describe('Destructive – grant and revoke admin', () => {
  test('the admin role opens and closes the admin area for that user', async ({
    adminPage,
    disposablePage,
    disposableUser,
  }) => {
    test.slow(true, TWO_PEOPLE_SLOW)
    // Baseline: a plain member's account menu has no way in. (That the route
    // turns them away is checked at the end, once the role is gone again.)
    let menu = await openAccountMenu(disposablePage)
    await expect(menu.getByTestId('nav-user-platform')).toHaveCount(0)

    const row = await findUserRow(adminPage, disposableUser.email)
    await runCriticalRowAction(adminPage, row, MENU.makeAdmin)
    await expect(row).toContainText('admin')

    // A fresh load re-fetches the profile, so the menu picks the role up.
    await disposablePage.goto('/app/home')
    menu = await openAccountMenu(disposablePage)
    await menu.getByTestId('nav-user-platform').click()
    await expect(disposablePage).toHaveURL(/\/app\/admin$/)
    await disposablePage.getByTestId('sidebar-link-admin-users').click()
    await expect(disposablePage).toHaveURL(/\/app\/admin\/users/)
    await expect(disposablePage.getByTestId('users-table')).toBeVisible()

    await runCriticalRowAction(adminPage, row, MENU.removeAdmin)
    await expect(row).not.toContainText('admin')

    await disposablePage.goto('/app/admin/users')
    await expect(disposablePage).toHaveURL(/\/app\/home/)
    menu = await openAccountMenu(disposablePage)
    await expect(menu.getByTestId('nav-user-platform')).toHaveCount(0)
  })
})

test.describe('Destructive – delete an account as the superadmin', () => {
  test('a wrong password changes nothing; the right one deletes the account', async ({
    adminPage,
    adminUser,
    disposableUser,
  }) => {
    const row = await findUserRow(adminPage, disposableUser.email)
    await runRowAction(adminPage, row, MENU.delete)
    const dialog = adminPage.getByTestId('delete-user-dialog')
    await expect(dialog).toBeVisible()

    await confirmCritical(adminPage, { reason: 'E2E: wrong password', password: 'not-it' })
    await expect(dialog.getByTestId('critical-confirm-password-error')).toBeVisible()
    const stillThere = await serverApiRaw('GET', `/users/${disposableUser.id}`, adminUser.email)
    expect(stillThere.status).toBe(200)

    const deleted = adminPage.waitForResponse(
      (r) =>
        r.url().endsWith(`/admin/users/${disposableUser.id}`) && r.request().method() === 'DELETE',
    )
    await confirmCritical(adminPage, { reason: 'E2E: duplicate', password: E2E_ADMIN_PASSWORD })
    const response = await deleted
    expect(response.status()).toBe(204)
    expect(response.request().postDataJSON()).toMatchObject({
      reason: 'E2E: duplicate',
      transfer_to_user_id: null,
    })
    await expect(dialog).toBeHidden()
    await expect(row).toBeHidden()

    const gone = await serverApiRaw('GET', `/users/${disposableUser.id}`, adminUser.email)
    expect(gone.status).toBe(404)
  })
})
