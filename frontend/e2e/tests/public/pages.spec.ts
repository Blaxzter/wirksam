/**
 * Header navigation on the pre-auth pages.
 *
 * About and How It Works are sections of the landing page rather than routes
 * of their own, so the header links set a hash instead of pushing a new view. Features is both: a
 * section on the landing page, and the overview page from anywhere else.
 */
import { expect, test } from '@playwright/test'

test.describe('public pages', () => {
  test('header links jump to the landing page sections', async ({ page }) => {
    await page.goto('/')

    const header = page.getByRole('banner')
    await header.getByRole('link', { name: /how it works|so funktioniert/i }).click()
    await expect(page).toHaveURL(/#how-it-works$/)
    await expect(page.locator('#how-it-works')).toBeInViewport()
  })

  test('a legal page can navigate back into a landing section', async ({ page }) => {
    await page.goto('/privacy')

    const header = page.getByRole('banner')
    await header.getByRole('link', { name: /about|über/i }).click()
    await expect(page).toHaveURL(/\/#about$/)
    await expect(page.locator('#about')).toBeVisible()
  })

  test('away from the landing page, Features leads to the overview', async ({ page }) => {
    await page.goto('/privacy')
    await page.getByRole('banner').getByRole('link', { name: 'Features' }).click()
    await expect(page).toHaveURL(/\/features$/)
  })
})
