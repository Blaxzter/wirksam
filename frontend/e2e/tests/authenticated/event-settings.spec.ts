/**
 * E2E tests for an event's details: the Details page of its admin area
 * (/app/manage/:eventId/details), and /app/event-settings, the members' page,
 * which sends whoever runs the event on to that area. The area itself (old
 * addresses, menus, the way back) is covered in event-area.spec.ts.
 */
import { expect, test } from '../../fixtures.js'
import {
  type EventRead,
  type TaskRead,
  api,
  createTaskWithShifts,
  createEvent,
  deleteTask,
  deleteEvent,
  futureDate,
  uniqueName,
} from '../../helpers/api.js'

function detailsUrl(eventId: string): string {
  return `/app/manage/${eventId}/details`
}

// ── Edit event details ───────────────────────────────────────────────────────

test.describe('Event details – the form', () => {
  let event: EventRead

  test.beforeEach(async ({ adminPage: page }) => {
    event = await createEvent(page, uniqueName('E2E Edit'))
  })

  test.afterEach(async () => {
    await deleteEvent(event.id).catch(() => {})
  })

  test('the event settings open on Details in the event area', async ({ adminPage: page }) => {
    await page.goto(`/app/event-settings/${event.id}`)
    await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/details$`))
    await expect(page.getByTestId('manage-section-details')).toBeVisible()
    await expect(page.getByRole('textbox').first()).toBeVisible()
  })

  test('edit form is pre-filled with the target event data', async ({ adminPage: page }) => {
    await page.goto(detailsUrl(event.id))
    await expect(page.locator('input').first()).toHaveValue(event.name)
  })

  test('can update event name via edit form', async ({ adminPage: page }) => {
    await page.goto(detailsUrl(event.id))

    const newName = uniqueName('E2E Renamed')
    await page.locator('input').first().fill(newName)
    await page.getByTestId('btn-save-event').click()

    // Name is persisted — the head of the area's menu shows the event name
    await expect(page.getByTestId('area-sidebar')).toContainText(newName)
  })

  test('can update event description', async ({ adminPage: page }) => {
    await page.goto(detailsUrl(event.id))
    await page.locator('textarea').first().fill('Updated via E2E test')

    // Wait for the PATCH to settle before reading back — clicking save and
    // GETing immediately races the request and intermittently sees the old
    // (null) description.
    await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes(`/events/${event.id}`) &&
          resp.request().method() === 'PATCH' &&
          resp.ok(),
      ),
      page.getByTestId('btn-save-event').click(),
    ])

    const updated = await api<EventRead>(page, 'GET', `/events/${event.id}`)
    expect(updated.description).toBe('Updated via E2E test')
  })

  test('a draft can be published and made public', async ({ adminPage: page }) => {
    const draft = await createEvent(page, uniqueName('E2E Draft'), 'draft')
    try {
      await page.goto(detailsUrl(draft.id))
      await expect(page.getByTestId('btn-event-status-draft')).toHaveAttribute(
        'aria-pressed',
        'true',
      )

      await page.getByTestId('btn-visibility-public').click()
      await expect(page.getByTestId('public-unpublished-note')).toBeVisible()
      await page.getByTestId('btn-event-status-published').click()
      await expect(page.getByTestId('public-unpublished-note')).toBeHidden()

      await Promise.all([
        page.waitForResponse(
          (resp) =>
            resp.url().includes(`/events/${draft.id}`) &&
            resp.request().method() === 'PATCH' &&
            resp.ok(),
        ),
        page.getByTestId('btn-save-event').click(),
      ])

      const updated = await api<EventRead>(page, 'GET', `/events/${draft.id}`)
      expect(updated.status).toBe('published')
      expect(updated.visibility).toBe('public')
    } finally {
      await deleteEvent(draft.id).catch(() => {})
    }
  })

  test('changing pages keeps the view instead of loading the event again', async ({
    adminPage: page,
  }) => {
    await page.goto(detailsUrl(event.id))
    const name = page.getByTestId('manage-section-details').locator('input').first()
    await expect(name).toHaveValue(event.name)

    const eventReads: string[] = []
    page.on('request', (req) => {
      if (req.method() === 'GET' && new URL(req.url()).pathname.endsWith(`/events/${event.id}`))
        eventReads.push(req.url())
    })
    const heading = page.getByTestId('page-heading')
    const headingAt = async () => {
      const box = await heading.boundingBox()
      return { x: box?.x, y: box?.y }
    }
    const before = await headingAt()

    for (const [section, title] of [
      ['people', 'People'],
      ['hours', 'Hours'],
      ['locations', 'Locations'],
      ['map', 'Map'],
      ['details', 'Details'],
    ] as const) {
      await page.getByTestId(`sidebar-link-manage-${section}`).click()
      await expect(page).toHaveURL(new RegExp(`/app/manage/${event.id}/${section}$`))
      await expect(heading).toHaveText(title)
      // The heading holds still: the map used to widen the page under it.
      expect(await headingAt()).toEqual(before)
    }
    await expect(name).toHaveValue(event.name)
    expect(eventReads).toEqual([])
  })

  test('falls back to selected event when the address names none', async ({
    adminPage: page,
    workerEvent,
  }) => {
    await page.goto('/app/event-settings')
    await expect(page).toHaveURL(new RegExp(`/app/manage/${workerEvent.id}/details$`))
    await expect(page.locator('input').first()).toHaveValue(workerEvent.name)
  })
})

// ── Edit with tasks (date constraints) ──────────────────────────────────────

test.describe('Event details – date constraints', () => {
  let event: EventRead
  let task: TaskRead

  test.beforeEach(async ({ adminPage: page }) => {
    event = await api<EventRead>(page, 'POST', '/events/', {
      name: uniqueName('E2E Constrained'),
      status: 'published',
      start_date: futureDate(30),
      end_date: futureDate(34),
    })
    const created = await createTaskWithShifts(page, {
      name: uniqueName('E2E Constraint Task'),
      startDate: futureDate(31),
      endDate: futureDate(32),
      eventId: event.id,
    })
    task = created.task
  })

  test.afterEach(async ({ adminPage: page }) => {
    await deleteTask(page, task?.id).catch(() => {})
    await deleteEvent(event.id).catch(() => {})
  })

  test('shows calendar legend when tasks exist', async ({ adminPage: page }) => {
    await page.goto(detailsUrl(event.id))
    // Legend labels use the "task" noun (Task start / Task end / Task day)
    await expect(page.getByText(/task.?start|veranstaltungs.?beginn/i)).toBeVisible()
  })

  test('shows task boundary hints', async ({ adminPage: page }) => {
    await page.goto(detailsUrl(event.id))
    await expect(page.getByText(/earliest|früheste/i)).toBeVisible()
  })

  test('shows shift-dates card when tasks exist', async ({ adminPage: page }) => {
    await page.goto(detailsUrl(event.id))
    await expect(
      page.getByRole('heading', { name: /move the whole event|ganze veranstaltung verschieben/i }),
    ).toBeVisible()
  })

  test('API rejects end_date before earliest task start', async ({ adminPage: page }) => {
    try {
      await api(page, 'PATCH', `/events/${event.id}`, { end_date: futureDate(29) })
      expect(true, 'Expected 422 but request succeeded').toBe(false)
    } catch (e) {
      // eslint-disable-next-line playwright/no-conditional-expect
      expect(String(e)).toContain('422')
    }
  })
})

// ── Shift dates ──────────────────────────────────────────────────────────────

test.describe('Event details – shift dates', () => {
  let event: EventRead
  let task: TaskRead

  test.beforeEach(async ({ adminPage: page }) => {
    event = await api<EventRead>(page, 'POST', '/events/', {
      name: uniqueName('E2E Shift'),
      status: 'published',
      start_date: futureDate(30),
      end_date: futureDate(34),
    })
    const created = await createTaskWithShifts(page, {
      name: uniqueName('E2E Shift Task'),
      startDate: futureDate(31),
      endDate: futureDate(32),
      eventId: event.id,
    })
    task = created.task
  })

  test.afterEach(async ({ adminPage: page }) => {
    await deleteTask(page, task?.id).catch(() => {})
    await deleteEvent(event.id).catch(() => {})
  })

  test('shift-dates API shifts event start forward', async ({ adminPage: page }) => {
    const newStart = futureDate(37)
    const shifted = await api<EventRead>(page, 'POST', `/events/${event.id}/shift-dates`, {
      new_start_date: newStart,
    })
    expect(shifted.start_date).toBe(newStart)
  })

  test('shift-dates API shifts task dates along with the event', async ({ adminPage: page }) => {
    const originalTaskStart = task.start_date
    await api(page, 'POST', `/events/${event.id}/shift-dates`, {
      new_start_date: futureDate(37),
    })

    const updatedTask = await api<TaskRead>(page, 'GET', `/tasks/${task.id}`)
    expect(updatedTask.start_date).not.toBe(originalTaskStart)
  })

  test('shift-dates with same start date is a no-op', async ({ adminPage: page }) => {
    const shifted = await api<EventRead>(page, 'POST', `/events/${event.id}/shift-dates`, {
      new_start_date: event.start_date,
    })
    expect(shifted.start_date).toBe(event.start_date)
    expect(shifted.end_date).toBe(event.end_date)
  })

  test('shift-dates card is hidden when the event has no tasks', async ({ adminPage: page }) => {
    const emptyEvent = await createEvent(page, uniqueName('E2E Empty Shift'))
    try {
      await page.goto(detailsUrl(emptyEvent.id))
      await expect(page.getByTestId('btn-save-event')).toBeVisible()
      await expect(page.getByTestId('btn-shift-dates')).toBeHidden()
    } finally {
      await deleteEvent(emptyEvent.id)
    }
  })
})

// ── Member restrictions ─────────────────────────────────────────────────────

test.describe('Event Settings – member restrictions', () => {
  let event: EventRead

  test.beforeEach(async ({ adminPage: page }) => {
    event = await createEvent(page, uniqueName('E2E Member Edit'))
  })

  test.afterEach(async () => {
    await deleteEvent(event.id).catch(() => {})
  })

  test('a non-member cannot see the event settings content', async ({
    memberPage: member,
  }) => {
    // The route itself is open — access is decided per event. This event was
    // created by the admin and the member was never invited, so it is 404 to
    // them and no editing surface renders.
    await member.goto(`/app/event-settings/${event.id}`)
    await expect(member.getByTestId('section-event-members')).toBeHidden()
    await expect(member.getByTestId('tab-people')).toBeHidden()
    await expect(member.getByTestId('btn-save-event')).toHaveCount(0)
  })

  test('member cannot shift dates via API', async ({ memberPage: member }) => {
    try {
      await api(member, 'POST', `/events/${event.id}/shift-dates`, {
        new_start_date: futureDate(40),
      })
      expect(true, 'Expected 403 but request succeeded').toBe(false)
    } catch (e) {
      // eslint-disable-next-line playwright/no-conditional-expect
      expect(String(e)).toContain('403')
    }
  })
})
