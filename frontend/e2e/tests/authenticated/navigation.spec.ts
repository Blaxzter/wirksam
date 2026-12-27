/**
 * E2E tests for Navigation, Sidebar, Breadcrumbs, and 404 page.
 */

import { test, expect } from '../../fixtures.js'
import { openPlatform } from '../../helpers/ui.js'

// ── sidebar navigation ──────────────────────────────────────────────────────

test.describe('Sidebar – links', () => {
  test('shows Home link', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-home')).toBeVisible()
  })

  test('shows Tasks link', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-tasks')).toBeVisible()
  })

  test('shows My Bookings link', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-my-bookings')).toBeVisible()
  })

  test('shows Availability link', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-availability')).toBeVisible()
  })

  test('shows the Organise links for whoever runs the event', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-manage-overview')).toContainText('Manage event')
    await expect(page.getByTestId('sidebar-link-my-events')).toContainText('My events')
    await expect(page.getByTestId('sidebar-link-reporting')).toBeVisible()
  })

  test('the account menu, not the sidebar, leads a superadmin to the platform', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-my-events')).toBeVisible()
    await expect(page.getByTestId('sidebar-link-admin-users')).toHaveCount(0)
    await page.getByTestId('nav-user-menu').click()
    await expect(page.getByTestId('nav-user-platform')).toBeVisible()
  })

  test('shows user profile button in sidebar', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByTestId('nav-user-menu')).toBeVisible()
  })
})

// ── sidebar navigation (clicking) ───────────────────────────────────────────

test.describe('Sidebar – navigation', () => {
  test('Home link navigates to dashboard', async ({ adminPage: page }) => {
    await page.goto('/app/tasks')
    await page.getByTestId('sidebar-link-home').click()
    await expect(page).toHaveURL(/\/app\/home/)
  })

  test('Manage event link opens the event’s area with a menu of its own', async ({
    adminPage: page,
    workerEvent,
  }) => {
    await page.goto('/app/home')
    await page.getByTestId('sidebar-link-manage-overview').click()
    await expect(page).toHaveURL(new RegExp(`/app/manage/${workerEvent.id}$`))
    await expect(page.getByTestId('area-sidebar')).toContainText(workerEvent.name)
    await expect(page.getByTestId('sidebar-link-manage-people')).toBeVisible()
    await expect(page.getByTestId('sidebar-link-tasks')).toHaveCount(0)
  })

  test('My events link navigates to /app/events', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await page.getByTestId('sidebar-link-my-events').click()
    await expect(page).toHaveURL(/\/app\/events/)
  })

  test('Tasks link navigates correctly', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await page.getByTestId('sidebar-link-tasks').click()
    await expect(page).toHaveURL(/\/app\/tasks/)
  })

  test('My Bookings link navigates correctly', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await page.getByTestId('sidebar-link-my-bookings').click()
    await expect(page).toHaveURL(/\/app\/bookings/)
  })

  test('Availability link navigates correctly', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await page.getByTestId('sidebar-link-availability').click()
    await expect(page).toHaveURL(/\/app\/availability/)
  })

  test('Users link of the platform menu navigates correctly', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await openPlatform(page)
    await page.getByTestId('sidebar-link-admin-users').click()
    await expect(page).toHaveURL(/\/app\/admin\/users/)
  })
})

// ── breadcrumbs ──────────────────────────────────────────────────────────────

test.describe('Breadcrumbs', () => {
  test('dashboard shows breadcrumb navigation', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toBeVisible()
  })

  test('tasks page shows breadcrumbs', async ({ adminPage: page }) => {
    await page.goto('/app/tasks')
    await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toBeVisible()
  })
})

test.describe('Breadcrumbs – not in the areas', () => {
  // The bar names the area instead, and the way out is the menu's back link.
  test('an area page has the back link and no breadcrumbs', async ({
    adminPage: page,
    workerEvent,
  }) => {
    for (const path of [`/app/manage/${workerEvent.id}`, '/app/admin']) {
      await page.goto(path)
      await expect(page.getByTestId('area-back')).toBeVisible()
      await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toHaveCount(0)
    }
  })
})

// ── settings event switcher ─────────────────────────────────────────────────

test.describe('Settings – active event', () => {
  test('current event is shown on the active-event settings page', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/settings/event')
    await expect(page.getByTestId('settings-active-event-name')).toBeVisible()
  })

  test('change button navigates to the event picker', async ({ adminPage: page }) => {
    await page.goto('/app/settings/event')
    await page.getByTestId('settings-active-event-change').click()
    await expect(page).toHaveURL(/\/app\/select-event/)
    await expect(page.getByTestId('page-heading')).toBeVisible()
  })
})

// ── sidebar toggle ───────────────────────────────────────────────────────────

test.describe('Sidebar – toggle', () => {
  test('Toggle Sidebar button is visible', async ({ adminPage: page }) => {
    await page.goto('/app/home')
    // SidebarTrigger in the header (data-sidebar="trigger")
    await expect(page.locator('[data-sidebar="trigger"]')).toBeVisible()
  })
})

// ── 404 page ─────────────────────────────────────────────────────────────────

test.describe('404 – not found', () => {
  test('navigating to non-existent route shows 404', async ({ adminPage: page }) => {
    await page.goto('/this-does-not-exist-at-all')
    await expect(page.getByTestId('page-heading')).toBeVisible()
  })

  test('navigating to /404 directly shows not found page', async ({ adminPage: page }) => {
    await page.goto('/404')
    await expect(page.getByTestId('page-heading')).toBeVisible()
  })

  test('404 page has go home button', async ({ adminPage: page }) => {
    await page.goto('/404')
    await expect(page.getByTestId('btn-go-home')).toBeVisible()
  })
})

// ── member sidebar ───────────────────────────────────────────────────────────

test.describe('Member sidebar – no admin links', () => {
  test('member does not see the Organise links', async ({ memberPage: member }) => {
    await member.goto('/app/home')
    // Something that comes with the selected event, so a missing link is not just late.
    await expect(member.getByTestId('sidebar-link-availability')).toBeVisible()
    await expect(member.getByTestId('sidebar-link-manage-overview')).toBeHidden()
    await expect(member.getByTestId('sidebar-link-my-events')).toBeHidden()
  })

  test('member does not see a way to the platform', async ({ memberPage: member }) => {
    await member.goto('/app/home')
    await expect(member.getByTestId('sidebar-link-admin-users')).toBeHidden()
    await member.getByTestId('nav-user-menu').click()
    await expect(member.getByTestId('nav-user-settings')).toBeVisible()
    await expect(member.getByTestId('nav-user-platform')).toHaveCount(0)
  })
})
