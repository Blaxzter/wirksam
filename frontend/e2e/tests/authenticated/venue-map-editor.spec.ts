/**
 * E2E tests for the venue map editor (#185): the event's area → "Map".
 *
 * Runs as a disposable organiser in an event of their own, selected, because
 * the everyday sidebar's "Map" entry follows the selected event's `venue_plan_count`
 * and the shared `adminUser` must not be repointed (see e2e/CLAUDE.md).
 *
 * Pins are checked through the API after each gesture: the editor updates its
 * own copy optimistically, so only a read-back proves the request went out.
 */
import type { Locator, Page } from '@playwright/test'

import { expect, test } from '../../fixtures.js'
import {
  type EventRead,
  FLOORPLAN_PATH,
  type LocationRead,
  type VenueMarkerRead,
  api,
  createEvent,
  createLocation,
  deleteEvent,
  futureDate,
  setSelectedEvent,
  uniqueName,
} from '../../helpers/api.js'

let event: EventRead
let location: LocationRead

async function readMarkers(page: Page): Promise<VenueMarkerRead[]> {
  const map = await api<{ plans: { markers?: VenueMarkerRead[] }[] }>(
    page,
    'GET',
    `/events/${event.id}/venue-map`,
  )
  return map.plans.flatMap((p) => p.markers ?? [])
}

/** Click the plan at a fraction of its box (clear of the zoom buttons and banner). */
async function clickCanvasAt(canvas: Locator, fx: number, fy: number) {
  const box = await canvas.boundingBox()
  if (!box) throw new Error('editor canvas has no box')
  await canvas.page().mouse.click(box.x + box.width * fx, box.y + box.height * fy)
}

/** What the everyday menu's "Map" entry goes by: plans with a picture or a drawing. */
async function planCount(page: Page): Promise<number | undefined> {
  return (await api<EventRead>(page, 'GET', `/events/${event.id}`)).venue_plan_count
}

test.beforeEach(async ({ disposablePage: page }) => {
  event = await createEvent(page, uniqueName('E2E Map Editor'), 'published', 'private', {
    start: futureDate(1),
    end: futureDate(3),
  })
  await setSelectedEvent(page, event.id)
  location = await createLocation(page, event.id, { name: 'Main Stage' })
})

test.afterEach(async () => {
  await deleteEvent(event.id).catch(() => {})
})

test.describe('Venue map editor', () => {
  test('add a plan, upload a picture, place and drag pins', async ({ disposablePage: page }) => {
    // No plan with a picture yet, so the everyday nav has no "Map" entry.
    await page.goto('/app/home')
    await expect(page.getByTestId('sidebar-link-manage-overview')).toBeVisible()
    await expect(page.getByTestId('sidebar-link-event-map')).toHaveCount(0)

    await page.getByTestId('sidebar-link-manage-overview').click()
    await page.getByTestId('sidebar-link-manage-map').click()
    const editor = page.getByTestId('venue-map-editor')
    await expect(editor.getByTestId('map-editor-empty')).toBeVisible()

    // ── Add a plan from a picture ──
    await editor.getByTestId('plan-add').click()
    await page.getByTestId('plan-name-input').fill('Grounds')
    // The dialog asks: draw it yourself (the default) or use a picture.
    await expect(page.getByTestId('plan-create-blank').locator('input')).toBeChecked()
    await page.getByTestId('plan-create-picture').click()
    await page.getByTestId('plan-name-save').click()
    // The side panel offers the upload big; the canvas is already there.
    await expect(editor.getByTestId('picture-card').getByTestId('plan-upload-zone')).toBeVisible()
    // A plan without a picture or a drawing still does not count.
    expect(await planCount(page)).toBe(0)

    // ── Upload the picture ──
    await editor.getByTestId('plan-upload-input').first().setInputFiles(FLOORPLAN_PATH)
    const canvas = editor.getByTestId('editor-canvas')
    await expect(canvas).toBeVisible()
    await expect(canvas.locator('image')).toHaveAttribute('href', /^blob:/)
    await expect(canvas).not.toHaveAttribute('aria-busy', 'true')

    // Back in the app the entry is there, without a reload; then on with the pins.
    await page.getByTestId('area-back').click()
    await expect(page.getByTestId('sidebar-link-event-map')).toBeVisible()
    await page.goBack()
    await expect(canvas).toBeVisible()
    await expect(canvas).not.toHaveAttribute('aria-busy', 'true')

    // ── Place the location by clicking on the plan ──
    await editor.getByTestId(`palette-location-${location.id}`).click()
    await expect(editor.getByTestId('placement-banner')).toContainText('Main Stage')
    await clickCanvasAt(canvas, 0.3, 0.5)
    const pin = canvas.getByTestId(`map-marker-${location.id}`)
    await expect(pin).toBeVisible()
    await expect(editor.getByTestId('placement-banner')).toHaveCount(0)
    // Placed locations leave the palette.
    await expect(editor.getByTestId(`palette-location-${location.id}`)).toHaveCount(0)

    const [placed] = await readMarkers(page)
    expect(placed.location_id).toBe(location.id)
    expect(placed.kind).toBe('location')

    // ── Drag it ──
    const box = (await pin.boundingBox())!
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const saved = page.waitForResponse(
      (r) => r.url().includes(`/venue-markers/${placed.id}`) && r.request().method() === 'PATCH',
    )
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y - 40, { steps: 8 })
    await page.mouse.move(from.x + 120, from.y - 80, { steps: 8 })
    await page.mouse.up()
    expect((await saved).ok()).toBe(true)

    const [moved] = await readMarkers(page)
    expect(moved.id).toBe(placed.id)
    expect(moved.x).toBeGreaterThan(placed.x)
    expect(moved.y).toBeLessThan(placed.y)

    // ── A generic pin ──
    await editor.getByTestId('palette-kind-first_aid').click()
    await expect(editor.getByTestId('placement-banner')).toBeVisible()
    await clickCanvasAt(canvas, 0.7, 0.6)
    await expect(editor.getByTestId('marker-panel')).toBeVisible()
    await expect(editor.getByTestId('marker-kind')).toHaveText('First aid')

    const markers = await readMarkers(page)
    expect(markers).toHaveLength(2)
    const firstAid = markers.find((m) => m.kind === 'first_aid')
    expect(firstAid?.location_id).toBeNull()
    expect(firstAid?.x).toBeGreaterThan(0.5)

    // ── Edit in place from the map page ──
    await page.goto(`/app/map/${event.id}`)
    await expect(page.getByTestId(`map-marker-${location.id}`)).toBeVisible()
    await page.getByTestId('map-edit').click()
    const inPlace = page.getByTestId('venue-map-editor')
    await expect(inPlace.getByTestId('editor-canvas')).toBeVisible()
    await expect(inPlace.getByTestId('plan-upload-replace')).toBeVisible()
    // Editing in place keeps the page at window height, like the map itself.
    await expect
      .poll(() => page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight))
      .toBeLessThanOrEqual(0)
    await page.getByTestId('map-edit-done').click()
    await expect(inPlace).toHaveCount(0)
    await expect(page.getByTestId(`map-marker-${location.id}`)).toBeVisible()
  })
})
