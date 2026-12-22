/**
 * The superadmin's platform pages in the navigation: the admin finds the
 * overview, all events and the activity log next to user management and each
 * one opens; a member never sees the entries and is sent home from the URLs.
 */

import { test, expect } from '../../fixtures.js'

const PAGES = [
  { link: 'sidebar-link-admin-overview', path: '/app/admin', heading: 'Platform overview' },
  { link: 'sidebar-link-admin-events', path: '/app/admin/events', heading: 'All events' },
  { link: 'sidebar-link-admin-activity', path: '/app/admin/activity', heading: 'Activity & admin log' },
] as const

test.describe('Platform administration – navigation', () => {
  test('the admin sees the platform entries next to user management', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/home')
    for (const { link } of PAGES) {
      await expect(page.getByTestId(link)).toBeVisible()
    }
    await expect(page.getByTestId('sidebar-link-admin-users')).toBeVisible()
  })

  for (const { link, path, heading } of PAGES) {
    test(`${heading} opens from the sidebar`, async ({ adminPage: page }) => {
      await page.goto('/app/home')
      await page.getByTestId(link).click()
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      await expect(page.getByTestId('page-heading')).toHaveText(heading)
    })
  }

  test('a member sees none of the entries', async ({ memberPage: member }) => {
    await member.goto('/app/home')
    await expect(member.getByTestId('page-heading')).toBeVisible()
    for (const { link } of PAGES) {
      await expect(member.getByTestId(link)).toBeHidden()
    }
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
