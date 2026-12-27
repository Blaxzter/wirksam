/**
 * The two admin areas on a phone (Pixel 7): a bottom bar of their own instead of
 * the everyday one, the way back in the top bar, the platform in the account
 * menu, and no page wider than a narrow phone.
 */
import type { Page } from '@playwright/test'

import { expect, test } from '../../fixtures.js'
import { type EventRead, createEvent, deleteEvent, uniqueName } from '../../helpers/api.js'
import { putJoinToastsAway } from '../../helpers/ui.js'

/** How far the page reaches past the screen, sideways. */
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

let event: EventRead

test.beforeEach(async ({ adminPage: page }) => {
  await putJoinToastsAway(page)
  event = await createEvent(page, uniqueName('E2E Area Phone'))
})

test.afterEach(async () => {
  await deleteEvent(event.id).catch(() => {})
})

test.describe('Admin areas – on a phone', () => {
  test('the event area has four pages in the bar and the rest behind "More"', async ({
    adminPage: page,
  }) => {
    await page.goto(`/app/manage/${event.id}`)
    const bar = page.getByTestId('area-bottom-nav')
    await expect(bar).toBeVisible()
    await expect(page.getByTestId('mobile-bottom-nav')).toHaveCount(0)
    await expect(bar.locator('[data-testid^="area-nav-"]')).toHaveCount(5)
    await expect(bar.getByTestId('area-nav-manage-overview')).toHaveAttribute(
      'aria-current',
      'page',
    )

    for (const section of ['people', 'details', 'hours'] as const) {
      await bar.getByTestId(`area-nav-manage-${section}`).click()
      await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/${section}$`))
      await expect(page.getByTestId(`manage-section-${section}`)).toBeVisible()
    }

    await bar.getByTestId('area-nav-more').click()
    const sheet = page.getByTestId('mobile-more-sheet')
    await expect(sheet.getByTestId('mobile-more-manage-map')).toBeVisible()
    // No task of this event has anything to do with vouchers.
    await expect(sheet.getByTestId('mobile-more-manage-vouchers')).toHaveCount(0)
    await sheet.getByTestId('mobile-more-manage-locations').click()
    await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/locations$`))
    await expect(sheet).toHaveCount(0)
  })

  test('the platform is in the account menu and has its four pages in the bar', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/home')
    await page.getByTestId('mobile-user-menu').click()
    await page.getByTestId('mobile-user-platform').click()
    await expect(page).toHaveURL(/\/app\/admin$/)

    const bar = page.getByTestId('area-bottom-nav')
    await expect(bar.locator('[data-testid^="area-nav-"]')).toHaveCount(4)
    await expect(page.getByTestId('area-nav-more')).toHaveCount(0)
    for (const [name, heading] of [
      ['events', 'Events'],
      ['users', 'Users'],
      ['activity', 'Activity & log'],
      ['overview', 'Overview'],
    ] as const) {
      await bar.getByTestId(`area-nav-admin-${name}`).click()
      await expect(page.getByTestId('page-heading')).toHaveText(heading)
    }

    // The way out is the account menu's, too.
    await page.getByTestId('mobile-user-menu').click()
    await page.getByTestId('mobile-user-area-back').click()
    await expect(page).toHaveURL(/\/app\/home$/)
    await expect(page.getByTestId('mobile-bottom-nav')).toBeVisible()
  })

  test('"Keep editing" after a link in the account menu puts the focus back on it', async ({
    adminPage: page,
  }) => {
    await page.goto(`/app/manage/${event.id}/details`)
    const name = page.getByTestId('manage-section-details').locator('input').first()
    await expect(name).toHaveValue(event.name)
    await name.fill('Typed, not saved')

    await page.getByTestId('mobile-user-menu').click()
    await page.getByTestId('mobile-user-platform').click()
    await page.getByTestId('btn-dialog-cancel').click()
    await expect(page.getByText('Discard your changes?')).toHaveCount(0)
    await expect(page.getByTestId('mobile-user-menu')).toBeFocused()
    await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/details$`))
  })

  test('the way back is in the top bar and big enough for a thumb', async ({ adminPage: page }) => {
    for (const path of [`/app/manage/${event.id}`, '/app/admin']) {
      await page.goto(path)
      const back = page.getByTestId('area-back-mobile')
      await expect(back).toBeVisible()
      const box = (await back.boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
      await back.click()
      await expect(page).toHaveURL(/\/app\/home$/)
    }
  })
})

test.describe('Admin areas – 320 px wide', () => {
  test('no page of the event area is wider than the screen', async ({ adminPage: page }) => {
    // Seven pages, each loaded from scratch.
    test.slow()
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto(`/app/manage/${event.id}`)
    await expect(page.getByTestId('manage-overview')).toBeVisible()
    await expect.poll(() => overflow(page), 'overview').toBeLessThanOrEqual(0)

    for (const [section, ready] of [
      ['people', 'event-member-row'],
      ['details', 'btn-save-event'],
      ['hours', 'manage-section-hours'],
      ['vouchers', 'vouchers-unused'],
      ['locations', 'manage-section-locations'],
      ['map', 'map-editor-empty'],
    ] as const) {
      await page.goto(`/app/manage/${event.id}/${section}`)
      await expect(page.getByTestId(ready)).toBeVisible()
      await expect.poll(() => overflow(page), section).toBeLessThanOrEqual(0)
    }
  })

  test('no page of the platform area is wider than the screen', async ({ adminPage: page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/app/admin')
    await expect(page.getByTestId('overview-content')).toHaveAttribute('aria-busy', 'false')
    await expect.poll(() => overflow(page), 'overview').toBeLessThanOrEqual(0)

    await page.goto('/app/admin/events')
    await expect(page.getByTestId('platform-events-list')).toBeVisible()
    await expect.poll(() => overflow(page), 'events').toBeLessThanOrEqual(0)

    await page.goto('/app/admin/users')
    await expect(
      page.getByTestId('users-table').or(page.getByTestId('users-grouped-list')),
    ).toBeVisible()
    await expect.poll(() => overflow(page), 'users').toBeLessThanOrEqual(0)

    await page.goto('/app/admin/activity')
    await expect(
      page.getByTestId('audit-log-list').or(page.getByTestId('audit-log-empty')),
    ).toBeVisible()
    await expect.poll(() => overflow(page), 'activity').toBeLessThanOrEqual(0)
  })
})
