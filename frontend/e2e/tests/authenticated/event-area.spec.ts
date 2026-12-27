/**
 * The admin area of one event (/app/manage/:eventId/...): who gets in, where the
 * old addresses of the event settings lead, what survives a change of page, and
 * that the area is about the event in its address while the app keeps showing
 * the one that is open there.
 *
 * What the pages do is covered elsewhere: event-settings.spec.ts (Details),
 * locations.spec.ts, venue-map-editor.spec.ts, multi-user/event-members.spec.ts.
 *
 * Tests that switch the open event or need one of their own run as a disposable
 * user, so the shared worker users keep theirs.
 */
import { expect, test } from '../../fixtures.js'
import {
  type EventRead,
  api,
  createEvent,
  deleteEvent,
  futureDate,
  uniqueName,
} from '../../helpers/api.js'

// ── Old addresses ────────────────────────────────────────────────────────────

test.describe('Event area – old addresses of the event settings', () => {
  const TEAM = '11111111-1111-4111-8111-111111111111'

  // Mails, push messages and bookmarks still say these.
  const OLD = [
    { query: '', path: (id: string) => `/app/manage/${id}/details` },
    { query: '?tab=details', path: (id: string) => `/app/manage/${id}/details` },
    { query: '?tab=people', path: (id: string) => `/app/manage/${id}/people` },
    { query: '?tab=managers', path: (id: string) => `/app/manage/${id}/people` },
    { query: '?tab=vouchers', path: (id: string) => `/app/manage/${id}/vouchers` },
    { query: '?tab=locations', path: (id: string) => `/app/manage/${id}/locations` },
    { query: '?tab=map', path: (id: string) => `/app/manage/${id}/map` },
    { query: '?tab=teams', path: (id: string) => `/app/teams/${id}` },
    { query: `?tab=teams&team=${TEAM}`, path: (id: string) => `/app/teams/${id}?team=${TEAM}` },
    // Whatever else is in the address goes along.
    {
      query: '?tab=people&from=mail#requests',
      path: (id: string) => `/app/manage/${id}/people?from=mail#requests`,
    },
  ]

  for (const { query, path } of OLD) {
    test(`/app/event-settings/:id${query} opens the right page`, async ({
      adminPage: page,
      workerEvent,
    }) => {
      await page.goto(`/app/event-settings/${workerEvent.id}${query}`)
      const { origin } = new URL(page.url())
      await expect(page).toHaveURL(`${origin}${path(workerEvent.id)}`)
      await expect(page.getByTestId('page-heading')).toBeVisible()
    })
  }
})

// ── Who gets in ──────────────────────────────────────────────────────────────

test.describe('Event area – who gets in', () => {
  test('a member is sent to the members’ page, to the same people', async ({
    memberPage: member,
    workerEvent,
  }) => {
    const { origin } = new URL(member.url())
    const settings = `${origin}/app/event-settings/${workerEvent.id}`

    await member.goto(`/app/manage/${workerEvent.id}`)
    await expect(member).toHaveURL(settings)
    await expect(member.getByTestId('tab-details')).toBeVisible()
    await expect(member.getByTestId('btn-save-event')).toHaveCount(0)
    await expect(member.getByTestId('area-back')).toHaveCount(0)

    await member.goto(`/app/manage/${workerEvent.id}/people`)
    await expect(member).toHaveURL(`${settings}?tab=people`)
    await expect(member.getByTestId('tab-people')).toHaveAttribute('aria-current', 'page')
  })

  test('an event that does not exist says so, inside the area', async ({ adminPage: page }) => {
    await page.goto('/app/manage/00000000-0000-4000-8000-000000000000/people')
    await expect(page.getByTestId('event-settings-missing')).toBeVisible()
    // The menu does not wait for a name for ever, nor list pages of nothing.
    await expect(page.getByTestId('area-title-loading')).toHaveCount(0)
    await expect(page.getByTestId('sidebar-link-manage-people')).toHaveCount(0)
    // Not a dead end.
    await page.getByTestId('area-back').click()
    await expect(page).toHaveURL(/\/app\/home$/)
  })
})

// ── Moving around ────────────────────────────────────────────────────────────

test.describe('Event area – moving around', () => {
  let event: EventRead

  test.beforeEach(async ({ adminPage: page }) => {
    event = await createEvent(page, uniqueName('E2E Area'))
  })

  test.afterEach(async () => {
    await deleteEvent(event.id).catch(() => {})
  })

  test('the overview lists every page and says what is still to set up', async ({
    adminPage: page,
  }) => {
    await page.goto(`/app/manage/${event.id}`)
    await expect(page.getByTestId('overview-nothing-waiting')).toBeVisible()
    await expect(page.getByTestId('overview-step-publish')).toHaveAttribute('data-done', 'true')
    await expect(page.getByTestId('overview-step-task')).toHaveAttribute('data-done', 'false')
    await expect(page.getByTestId('overview-step-people')).toHaveAttribute('data-done', 'false')
    // No task of this event earns or takes vouchers.
    await expect(page.getByTestId('overview-page-manage-vouchers')).toHaveCount(0)
    await expect(page.getByTestId('sidebar-link-manage-vouchers')).toHaveCount(0)

    for (const [section, title] of [
      ['people', 'People'],
      ['details', 'Details'],
      ['hours', 'Hours'],
      ['locations', 'Locations'],
      ['map', 'Map'],
    ] as const) {
      await page.getByTestId(`overview-page-manage-${section}`).click()
      await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/${section}$`))
      await expect(page.getByTestId('page-heading')).toHaveText(title)
      await expect(page.getByTestId(`manage-section-${section}`)).toBeVisible()
      await page.getByTestId('sidebar-link-manage-overview').click()
      await expect(page.getByTestId('manage-overview')).toBeVisible()
    }
  })

  test('what is typed survives a change of page, and leaving asks once', async ({
    adminPage: page,
  }) => {
    await page.goto(`/app/manage/${event.id}/details`)
    const name = page.getByTestId('manage-section-details').locator('input').first()
    await expect(name).toHaveValue(event.name)
    await name.fill('Typed, not saved')

    await page.getByTestId('sidebar-link-manage-people').click()
    const emails = page.getByTestId('input-invite-emails')
    await emails.fill('someone@example.com')
    // Within the area nothing is lost, so nothing is asked.
    await page.getByTestId('sidebar-link-manage-details').click()
    await expect(name).toBeVisible()
    await expect(name).toHaveValue('Typed, not saved')
    await page.getByTestId('sidebar-link-manage-people').click()
    await expect(emails).toHaveValue('someone@example.com')

    // Out of the area it is. "Keep editing" stays put.
    await page.getByTestId('area-back').click()
    await expect(page.getByText('Discard your changes?')).toBeVisible()
    await page.getByTestId('btn-dialog-cancel').click()
    await expect(page.getByText('Discard your changes?')).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/people$`))

    await page.getByTestId('area-back').click()
    await page.getByTestId('btn-dialog-confirm').click()
    await expect(page).toHaveURL(/\/app\/home$/)
    await expect(page.getByTestId('btn-dialog-confirm')).toHaveCount(0)
  })

  test('"Keep editing" after a link in the account menu puts the focus back on it', async ({
    adminPage: page,
  }) => {
    await page.goto(`/app/manage/${event.id}/details`)
    const name = page.getByTestId('manage-section-details').locator('input').first()
    await expect(name).toHaveValue(event.name)
    await name.fill('Typed, not saved')

    await page.getByTestId('nav-user-menu').click()
    await page.getByTestId('nav-user-settings').click()
    await page.getByTestId('btn-dialog-cancel').click()
    await expect(page.getByText('Discard your changes?')).toHaveCount(0)
    await expect(page.getByTestId('nav-user-menu')).toBeFocused()
    await expect(page).toHaveTitle(/^Details · /)
  })

  test('the way back is the page one came from, also after a reload', async ({
    adminPage: page,
  }) => {
    await page.goto('/app/bookings')
    await expect(page.getByTestId('page-heading')).toBeVisible()
    await page.goto(`/app/manage/${event.id}`)
    await page.getByTestId('sidebar-link-manage-hours').click()
    await expect(page.getByTestId('manage-section-hours')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('manage-section-hours')).toBeVisible()

    const back = page.getByTestId('area-back')
    await expect(back).toContainText('Back to the app')
    await back.click()
    await expect(page).toHaveURL(/\/app\/bookings$/)
    await expect(page.getByTestId('sidebar-link-tasks')).toBeVisible()
  })
})

test.describe('Event area – a request to join', () => {
  test('one that comes in meanwhile is there on People, and its notice leaves "Back" intact', async ({
    disposablePage: page,
    memberPage,
    memberUser,
  }) => {
    const event = await createEvent(page, uniqueName('E2E Area Meanwhile'))
    try {
      await page.goto(`/app/manage/${event.id}`)
      await expect(page.getByTestId('overview-nothing-waiting')).toBeVisible()
      await api(memberPage, 'POST', `/events/${event.id}/join-request`, {})
      await page.getByTestId('sidebar-link-manage-people').click()
      await expect(
        page.getByTestId('join-request-row').filter({ hasText: memberUser.email }),
      ).toBeVisible()
      await expect(page.getByTestId('sidebar-badge-manage-people')).toContainText('1')

      // The notice links to an old address, which leads on to People.
      await page.goto('/app/tasks')
      await page.getByTestId('sidebar-link-my-events').click()
      await expect(page).toHaveURL(/\/app\/events$/)
      await page.getByTestId('notification-bell').click()
      await page.getByTestId('notification-row').filter({ hasText: event.name }).first().click()
      await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/people$`))
      await page.goBack()
      await expect(page).toHaveURL(/\/app\/events$/)
      await page.goBack()
      await expect(page).toHaveURL(/\/app\/tasks$/)
    } finally {
      await deleteEvent(event.id).catch(() => {})
    }
  })
})

// ── The event in the address and the one the app has open ────────────────────

test.describe('Event area – another event than the open one', () => {
  test('managing it leaves the open event alone, until one opens it', async ({
    disposablePage: page,
    workerEvent,
  }) => {
    const event = await createEvent(page, uniqueName('E2E Area Other'))
    const selected = async () =>
      (await api<{ selected_event_id: string | null }>(page, 'GET', '/users/me')).selected_event_id
    try {
      await api(page, 'PATCH', `/events/${event.id}`, { primary_color: 'violet' })
      await page.goto(`/app/manage/${event.id}`)
      await expect(page.getByTestId('area-sidebar')).toContainText(event.name)
      // The bar wears the colour of the event it is about.
      await expect(page.locator('html')).toHaveAttribute('data-event-primary', 'violet')
      await expect(page.getByTestId('overview-other-event')).toContainText(
        `The app currently has “${workerEvent.name}” open.`,
      )

      // "Back" says that the app shows another event, and it does.
      const back = page.getByTestId('area-back')
      await expect(back).toContainText(`Open there: ${workerEvent.name}`)
      await back.click()
      await expect(page).toHaveURL(/\/app\/home$/)
      await expect(page.getByTestId('sidebar-link-home')).toBeVisible()
      await expect(page.locator('html')).not.toHaveAttribute('data-event-primary')
      expect(await selected()).toBe(workerEvent.id)

      await page.goto(`/app/manage/${event.id}`)
      await page.getByTestId('btn-open-in-app').click()
      await expect(page).toHaveURL(/\/app\/tasks$/)
      await expect(page.locator('html')).toHaveAttribute('data-event-primary', 'violet')
      expect(await selected()).toBe(event.id)

      // Now they are the same, and neither page says anything about another.
      await page.getByTestId('sidebar-link-manage-overview').click()
      await expect(page.getByTestId('manage-overview')).toBeVisible()
      await expect(page.getByTestId('overview-other-event')).toHaveCount(0)
      await expect(back).not.toContainText('Open there')
    } finally {
      await deleteEvent(event.id).catch(() => {})
    }
  })

  test('a request to join is counted in both menus until it is decided', async ({
    disposablePage: page,
    memberPage,
    memberUser,
  }) => {
    const event = await createEvent(page, uniqueName('E2E Area Requests'))
    try {
      await api(page, 'PUT', '/users/me/selected-event', { selected_event_id: event.id })
      await api(memberPage, 'POST', `/events/${event.id}/join-request`, {})

      await page.goto('/app/home')
      const everyday = page.getByTestId('sidebar-badge-manage-overview')
      await expect(everyday).toContainText('1')
      await page.getByTestId('sidebar-link-manage-overview').click()

      const badge = page.getByTestId('sidebar-badge-manage-people')
      await expect(badge).toContainText('1')
      await expect(page.getByTestId('overview-waiting-requests')).toHaveText('1 request to join')
      await page.getByTestId('overview-waiting-requests').click()
      await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/people$`))

      await page
        .getByTestId('join-request-row')
        .filter({ hasText: memberUser.email })
        .getByTestId('btn-approve-request')
        .click()
      await expect(page.getByTestId('join-requests-empty')).toBeVisible()
      await expect(badge).toHaveCount(0)

      await page.getByTestId('sidebar-link-manage-overview').click()
      await expect(page.getByTestId('overview-nothing-waiting')).toBeVisible()
      await expect(page.getByTestId('overview-step-people')).toHaveAttribute('data-done', 'true')

      await page.getByTestId('area-back').click()
      await expect(page.getByTestId('sidebar-link-manage-overview')).toBeVisible()
      await expect(everyday).toHaveCount(0)
    } finally {
      await deleteEvent(event.id).catch(() => {})
    }
  })
})

// ── After the event ──────────────────────────────────────────────────────────

test('an event that is over still opens, with what is left to do', async ({ adminPage: page }) => {
  const event = await createEvent(page, uniqueName('E2E Area Over'), 'published', 'private', {
    start: futureDate(-6),
    end: futureDate(-3),
  })
  try {
    await page.goto(`/app/manage/${event.id}`)
    await expect(page.getByTestId('overview-after-hours')).toBeVisible()
    await expect(page.getByTestId('overview-step-task')).toHaveCount(0)
    // It cannot be opened in the app any more, so that is not offered.
    await expect(page.getByTestId('overview-other-event')).toHaveCount(0)

    await page.getByTestId('overview-after-clone').click()
    await expect(page).toHaveURL(new RegExp(`/app/events/clone/${event.id}$`))
  } finally {
    await deleteEvent(event.id).catch(() => {})
  }
})
