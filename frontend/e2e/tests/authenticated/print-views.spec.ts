/**
 * E2E smoke tests for Print views.
 */
import { expect, test } from '../../fixtures.js'
import {
  type EventRead,
  type MappedEvent,
  type TaskWithShifts,
  api,
  batchShapes,
  bookShift,
  createEvent,
  createLocation,
  createTaskWithShifts,
  createVenuePlan,
  deleteEvent,
  deleteTask,
  listShifts,
  seedMappedEvent,
  uniqueName,
} from '../../helpers/api.js'

let created: TaskWithShifts
let event: EventRead

test.beforeEach(async ({ adminPage: page }) => {
  await page.goto('/app/tasks')
  event = await createEvent(page, uniqueName('E2E Print Event'))
  created = await createTaskWithShifts(page, {
    name: uniqueName('E2E Print Task'),
    status: 'published',
    startTime: '09:00',
    endTime: '12:00',
    slotDuration: 60,
    peoplePerShift: 2,
    eventId: event.id,
  })
})

test.afterEach(async ({ adminPage: page }) => {
  await deleteTask(page, created.task.id).catch(() => {})
  await deleteEvent(page, event.id).catch(() => {})
})

test.describe('Print Task – smoke', () => {
  test('print task page loads', async ({ adminPage: page }) => {
    await page.goto(`/print/tasks/${created.task.id}`)
    await expect(page).toHaveURL(new RegExp(`/print/tasks/${created.task.id}`))
  })

  test('shows print toolbar', async ({ adminPage: page }) => {
    await page.goto(`/print/tasks/${created.task.id}`)
    await expect(page.getByTestId('print-toolbar')).toBeVisible()
  })

  test('Back leads to the task when the sheet was opened on its own', async ({
    adminPage: page,
  }) => {
    await page.goto(`/print/tasks/${created.task.id}`)
    await page.getByTestId('print-back').click()
    await expect(page).toHaveURL(new RegExp(`/app/tasks/${created.task.id}$`))
  })

  test('shows print content', async ({ adminPage: page }) => {
    await page.goto(`/print/tasks/${created.task.id}`)
    await expect(page.getByTestId('print-content')).toBeVisible()
  })

  test('shows task name in print content', async ({ adminPage: page }) => {
    await page.goto(`/print/tasks/${created.task.id}`)
    // Dynamic task name from fixture
    await expect(page.getByText(created.task.name).first()).toBeVisible()
  })

  test('a task’s own sheet has a line per place and no QR code', async ({ adminPage: page }) => {
    await page.goto(`/print/tasks/${created.task.id}`)
    // Three hourly shifts of two places each.
    await expect(page.getByTestId('print-shift-line')).toHaveCount(6)
    await expect(page.getByTestId('print-qr')).toHaveCount(0)
  })
})

test.describe('Print Task Event – smoke', () => {
  test('print event page loads', async ({ adminPage: page }) => {
    await page.goto(`/print/events/${event.id}`)
    await expect(page).toHaveURL(new RegExp(`/print/events/${event.id}`))
  })

  test('shows print toolbar for event', async ({ adminPage: page }) => {
    await page.goto(`/print/events/${event.id}`)
    await expect(page.getByTestId('print-toolbar')).toBeVisible()
  })

  test('shows event name in print content', async ({ adminPage: page }) => {
    await page.goto(`/print/events/${event.id}`)
    // Dynamic event name from fixture
    await expect(page.getByText(event.name)).toBeVisible()
  })

  test('the overview keeps its QR code to the event in the app', async ({ adminPage: page }) => {
    await page.goto(`/print/events/${event.id}`)
    await expect(page.getByText('Scan to sign up online')).toBeVisible()
    await expect(page.getByRole('img', { name: 'QR Code' })).toBeVisible()
    await expect(page.getByTestId('shared-list-print-dialog')).toHaveCount(0)
  })
})

test.describe('Print – booked names', () => {
  test.beforeEach(async ({ adminPage: page }) => {
    const shifts = await listShifts(page, created.task.id)
    await bookShift(page, shifts[0].id)
  })

  test('unticking "Show booked names" on a task blanks the lines again', async ({
    adminPage: page,
    adminUser,
  }) => {
    await page.goto(`/print/tasks/${created.task.id}`)
    const content = page.getByTestId('print-content')
    const toggle = page.getByRole('checkbox', { name: /booked names|gebuchte namen/i })
    await expect(content).toBeVisible()

    await toggle.click()
    await expect(content.getByText(adminUser.name)).toBeVisible()

    await toggle.click()
    await expect(content.getByText(adminUser.name)).toHaveCount(0)
  })

  test('unticking "Show booked names" on the whole event blanks the lines again', async ({
    adminPage: page,
    adminUser,
  }) => {
    await page.goto(`/print/events/${event.id}?mode=all`)
    // An organiser is asked about a shared list first; without one the sheets
    // print without a QR code.
    const dialog = page.getByTestId('shared-list-print-dialog')
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toHaveCount(0)
    const content = page.getByTestId('print-content')
    const toggle = page.getByRole('checkbox', { name: /booked names|gebuchte namen/i })
    await expect(content).toBeVisible()
    await expect(content.getByTestId('print-qr')).toHaveCount(0)

    await toggle.click()
    await expect(content.getByText(adminUser.name)).toBeVisible()

    await toggle.click()
    await expect(content.getByText(adminUser.name)).toHaveCount(0)
  })
})

test.describe('Print – the whole event', () => {
  test('the task list leads an organiser to the print options', async ({ adminPage: page }) => {
    await page.goto('/app/tasks')
    await page.getByTestId('btn-print-event').click()
    await expect(page).toHaveURL(/\/app\/print$/)
    await expect(page.getByTestId('section-print')).toBeVisible()
  })

  test('the QR code on a sheet opens the tasks of that event for someone in it', async ({
    disposablePage: page,
  }) => {
    const mine = await createEvent(page, uniqueName('E2E QR Event'))
    try {
      await page.goto(`/app/events/${mine.id}`)
      await expect(page).toHaveURL(/\/app\/tasks/)
      const me = await api<{ selected_event_id: string }>(page, 'GET', '/users/me')
      expect(me.selected_event_id).toBe(mine.id)
    } finally {
      await deleteEvent(page, mine.id).catch(() => {})
    }
  })

  test('the same QR code offers Discover to someone who is not in the event', async ({
    memberPage: member,
  }) => {
    await member.goto(`/app/events/${event.id}`)
    await expect(member).toHaveURL(/\/app\/select-event.*tab=discover/)
    await expect(member.getByTestId('tab-discover')).toHaveAttribute('aria-selected', 'true')
  })
})

test.describe('Print Task – venue mini-map', () => {
  let mapped: MappedEvent

  test.beforeEach(async ({ adminPage: page }) => {
    mapped = await seedMappedEvent(page, { name: uniqueName('E2E Print Map Event') })
  })

  test.afterEach(async ({ adminPage: page }) => {
    await deleteTask(page, mapped.task.id).catch(() => {})
    await deleteEvent(page, mapped.event.id).catch(() => {})
  })

  test('a task whose location has a pin prints the mini-map', async ({ adminPage: page }) => {
    await page.goto(`/print/tasks/${mapped.task.id}`)
    const miniMap = page.getByTestId('print-mini-map')
    await expect(miniMap).toBeVisible()
    await expect(miniMap.locator('image')).toHaveAttribute('href', /^blob:/)
    // A static map for paper: no "open map" link.
    await expect(miniMap.getByRole('link')).toHaveCount(0)

    await page.getByTestId('print-toggle-map').click()
    await expect(miniMap).toHaveCount(0)
  })

  test('a place drawn on a blank plan prints its drawing', async ({ adminPage: page }) => {
    const location = await createLocation(page, event.id, { name: uniqueName('Drawn Hall') })
    const plan = await createVenuePlan(page, event.id, { name: 'Building', canvas: 'square' })
    const { shapes } = await batchShapes(page, plan.id, [
      {
        op: 'create',
        shape: {
          kind: 'rect',
          style: 'stage',
          points: [
            [0.3, 0.3],
            [0.7, 0.6],
          ],
          location_id: location.id,
        },
      },
    ])
    const { task } = await createTaskWithShifts(page, {
      name: uniqueName('E2E Print Drawn Task'),
      status: 'published',
      eventId: event.id,
      locationId: location.id,
      startTime: '09:00',
      endTime: '10:00',
      slotDuration: 60,
      peoplePerShift: 1,
    })
    try {
      await page.goto(`/print/tasks/${task.id}`)
      const miniMap = page.getByTestId('print-mini-map')
      await expect(miniMap).toBeVisible()
      // No picture: the plan is its drawing, with the place's room highlighted.
      await expect(miniMap.locator('image')).toHaveCount(0)
      const room = miniMap.getByTestId(`venue-shape-${shapes[0]!.id}`)
      await expect(room).toBeVisible()
      await expect(room).toHaveAttribute('data-selected-location', 'true')
    } finally {
      await deleteTask(page, task.id).catch(() => {})
    }
  })

  test('a task without a located pin prints no map', async ({ adminPage: page }) => {
    await page.goto(`/print/tasks/${created.task.id}`)
    await expect(page.getByTestId('print-content')).toBeVisible()
    await expect(page.getByTestId('print-mini-map')).toHaveCount(0)
    await expect(page.getByTestId('print-toggle-map')).toHaveCount(0)
  })
})
