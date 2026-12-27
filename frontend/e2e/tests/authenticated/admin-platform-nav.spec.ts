/**
 * The superadmin's platform area in the navigation: reached through the account
 * menu, with a menu of its own in which every page opens. The everyday sidebar
 * has no entry for it, a member is never offered it and is sent home from the
 * URLs. Coming and going is covered in platform-area.spec.ts.
 */
import { expect, test } from '../../fixtures.js'

const PAGES = [
  { link: 'sidebar-link-admin-overview', path: '/app/admin', heading: 'Overview' },
  { link: 'sidebar-link-admin-events', path: '/app/admin/events', heading: 'Events' },
  { link: 'sidebar-link-admin-users', path: '/app/admin/users', heading: 'Users' },
  { link: 'sidebar-link-admin-activity', path: '/app/admin/activity', heading: 'Activity & log' },
] as const

test.describe('Platform administration – navigation', () => {
  test('the everyday sidebar has no platform entry, the platform area has them all', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-my-events')).toBeVisible()
    for (const { link } of PAGES) {
      await expect(page.getByTestId(link)).toHaveCount(0)
    }

    await page.goto('/app/admin')
    for (const { link } of PAGES) {
      await expect(page.getByTestId(link)).toBeVisible()
    }
    await expect(page.getByTestId('sidebar-link-my-events')).toHaveCount(0)
  })

  for (const { link, path, heading } of PAGES) {
    test(`${heading} opens from the platform menu`, async ({ adminPage: page }) => {
      // From another page of the area, so the click is what gets there.
      await page.goto(path === '/app/admin' ? '/app/admin/users' : '/app/admin')
      await page.getByTestId(link).click()
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      await expect(page.getByTestId('page-heading')).toHaveText(heading)
      await expect(page.getByTestId(link)).toHaveAttribute('aria-current', 'page')
      await expect(page).toHaveTitle(`${heading} · Platform · WirkSam`)
    })
  }

  test('a member is offered none of it', async ({ memberPage: member }) => {
    await member.goto('/app/home')
    await expect(member.getByTestId('page-heading')).toBeVisible()
    for (const { link } of PAGES) {
      await expect(member.getByTestId(link)).toBeHidden()
    }
    await member.getByTestId('nav-user-menu').click()
    await expect(member.getByTestId('nav-user-settings')).toBeVisible()
    await expect(member.getByTestId('nav-user-platform')).toHaveCount(0)
  })

  for (const { path } of PAGES) {
    test(`a member opening ${path} ends up at home`, async ({ memberPage: member }) => {
      await member.goto(path)
      await expect(member).toHaveURL(/\/app\/home$/)
    })
  }
})

test.describe('Platform administration – a superadmin in no event', () => {
  // A fresh deployment's first superadmin belongs to no event yet; the
  // platform pages must not send them to the event picker.
  test.use({ disposableUserOptions: { roles: ['admin'], joinWorkerEvent: false } })

  for (const { path, heading } of PAGES) {
    test(`${heading} opens without a selected event`, async ({ disposablePage: page }) => {
      await page.goto(path)
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      await expect(page.getByTestId('page-heading')).toHaveText(heading)
    })
  }
})
