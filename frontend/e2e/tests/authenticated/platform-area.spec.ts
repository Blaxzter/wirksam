/**
 * Coming to the platform area and leaving it: through the account menu, back to
 * the exact page one was on, and from its list of events into the area of one of
 * them and back again.
 *
 * The pages themselves are covered in admin-platform-*.spec.ts, the menu and who
 * may see it in admin-platform-nav.spec.ts.
 */
import { expect, test } from '../../fixtures.js'
import { api, createEvent, deleteEvent, uniqueName } from '../../helpers/api.js'
import { openPlatform } from '../../helpers/ui.js'

test.describe('Platform area – in and out', () => {
  test('the way back leads to the page one was on, search included', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/tasks?search=lantern')
    await expect(page.getByTestId('page-heading')).toBeVisible()

    await openPlatform(page)
    await expect(page.getByTestId('area-sidebar-title')).toContainText('Platform')
    await page.getByTestId('sidebar-link-admin-users').click()
    await expect(page).toHaveURL(/\/app\/admin\/users$/)

    // In here the account menu offers the way out instead of the way in.
    await page.getByTestId('nav-user-menu').click()
    await expect(page.getByTestId('nav-user-area-back')).toBeVisible()
    await expect(page.getByTestId('nav-user-platform')).toHaveCount(0)
    await expect(page.getByTestId('nav-user-change-event')).toHaveCount(0)
    await page.keyboard.press('Escape')

    await page.getByTestId('area-back').click()
    await expect(page).toHaveURL(/\/app\/tasks\?(.*&)?search=lantern(&|$)/)
  })

  test('a pause while typing a search keeps the cursor in it', async ({ adminPage: page }) => {
    await page.goto('/app/admin/events')
    const search = page.getByTestId('platform-events-search').locator('input')
    await search.click()
    await page.keyboard.type('lan')
    // The search goes into the address after a pause.
    await expect(page).toHaveURL(/\?(.*&)?q=lan$/)
    await page.keyboard.type('tern')
    await expect(page).toHaveURL(/\?(.*&)?q=lantern$/)
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('lantern')
  })

  test('copies somebody else’s event from the list', async ({
    adminPage: page,
    disposablePage,
  }) => {
    const event = await createEvent(disposablePage, uniqueName('E2E Platform Copy'))
    try {
      await page.goto(`/app/admin/events?q=${encodeURIComponent(event.name)}`)
      const row = page.getByTestId(`platform-event-row-${event.id}`)
      await row.getByTestId('platform-event-actions').click()
      await page.getByTestId('platform-event-clone').click()
      await expect(page).toHaveURL(new RegExp(`/app/events/clone/${event.id}$`))
      await expect(page.locator('main')).toContainText(event.name)
    } finally {
      await deleteEvent(event.id).catch(() => {})
    }
  })

  test('an event opened from the list leads back to the list, and that to the app', async ({
    adminPage: page,
    disposablePage,
  }) => {
    const event = await createEvent(disposablePage, uniqueName('E2E Platform Open'))
    try {
      const list = `/app/admin/events?q=${encodeURIComponent(event.name)}`
      await page.goto(list)
      const row = page.getByTestId(`platform-event-row-${event.id}`)
      await row.getByTestId('platform-event-actions').click()
      await page.getByTestId('platform-event-open').click()

      await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}$`))
      const title = page.getByTestId('area-sidebar-title')
      await expect(title).toContainText(event.name)
      // They are not in this event; that they may open it at all is said here.
      await expect(title).toContainText('Management · Platform admin')
      // Opening it in the app is for its members.
      await expect(page.getByTestId('manage-overview')).toBeVisible()
      await expect(page.getByTestId('overview-other-event')).toHaveCount(0)

      await page.getByTestId('sidebar-link-manage-people').click()
      await expect(page.getByTestId('event-member-row')).toHaveCount(1)

      const back = page.getByTestId('area-back')
      await expect(back).toContainText('Back to the platform')
      await back.click()
      await expect(page).toHaveURL(/\/app\/admin\/events\?(.*&)?q=/)
      await expect(row).toBeVisible()

      // From the platform it always goes on to the app, never back to the event.
      await expect(back).toContainText('Back to the app')
      await back.click()
      await expect(page).toHaveURL(/\/app\/home$/)
    } finally {
      await deleteEvent(event.id).catch(() => {})
    }
  })
})

test.describe('Platform area – nothing of the open event', () => {
  test.use({ disposableUserOptions: { roles: ['admin'] } })

  test('neither its colours nor its switcher', async ({ disposablePage: page }) => {
    const event = await createEvent(page, uniqueName('E2E Platform Colours'))
    const html = page.locator('html')
    try {
      await api(page, 'PATCH', `/events/${event.id}`, { primary_color: 'violet' })
      await api(page, 'PUT', '/users/me/selected-event', { selected_event_id: event.id })
      await api(page, 'PATCH', '/users/me', { show_event_switcher_in_nav: true })
      await page.goto('/app/home')
      await expect(html).toHaveAttribute('data-event-primary', 'violet')
      await expect(page.getByTestId('sidebar-event-switcher')).toBeVisible()

      await openPlatform(page)
      await expect(html).not.toHaveAttribute('data-event-primary')
      await expect(page.getByTestId('sidebar-event-switcher')).toHaveCount(0)

      await page.getByTestId('area-back').click()
      await expect(html).toHaveAttribute('data-event-primary', 'violet')
    } finally {
      await deleteEvent(event.id).catch(() => {})
    }
  })
})

test.describe('Platform area – a superadmin in no event', () => {
  // Nothing of the everyday app opens for them, so the picker has the way in.
  test.use({ disposableUserOptions: { roles: ['admin'], joinWorkerEvent: false } })

  test('gets there from the event picker, and back to it', async ({ disposablePage: page }) => {
    await page.goto('/app/home')
    await expect(page).toHaveURL(/\/app\/select-event/)
    await page.getByTestId('btn-platform-admin').click()
    await expect(page).toHaveURL(/\/app\/admin$/)
    await expect(page.getByTestId('page-heading')).toHaveText('Overview')

    await page.getByTestId('area-back').click()
    await expect(page).toHaveURL(/\/app\/select-event/)
    await expect(page.getByTestId('btn-platform-admin')).toBeVisible()
  })
})
