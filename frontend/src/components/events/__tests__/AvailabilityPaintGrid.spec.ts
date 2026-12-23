// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AvailabilityPaintGrid from '@/components/events/AvailabilityPaintGrid.vue'

import i18n from '@/locales/i18n'

/** Mouse, finger and keyboard on the same hours. */

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: null }) }))

const passThrough = { template: '<div><slot /></div>' }

function mountGrid(cells: string[] = []) {
  const w = mount(AvailabilityPaintGrid, {
    attachTo: document.body,
    props: {
      days: [new Date(2026, 11, 23), new Date(2026, 11, 24)],
      hours: [22, 23, 0, 1],
      modelValue: new Set(cells),
      'onUpdate:modelValue': (v: Set<string>) => w.setProps({ modelValue: v }),
    },
    global: { plugins: [i18n], stubs: { HintTooltip: passThrough, ScrollRow: passThrough } },
  })
  return w
}
type Grid = ReturnType<typeof mountGrid>

const cell = (w: Grid, day: number, hour: number) =>
  w.get<HTMLButtonElement>(`[data-cell][data-day="${day}"][data-hour="${hour}"]`)
const on = (w: Grid) => [...w.props('modelValue')].sort()

/** jsdom has no `PointerEvent`; the grid reads these fields only. */
async function pointer(
  w: Grid,
  type: string,
  at: ReturnType<typeof cell>,
  x: number,
  kind: string,
) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 0 })
  Object.assign(e, { pointerId: 1, pointerType: kind })
  at.element.dispatchEvent(e)
  await w.vm.$nextTick()
}

/** What the browser sends after every press, with a `detail` of 1. */
async function pressedClick(w: Grid, at: ReturnType<typeof cell>) {
  at.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  await w.vm.$nextTick()
}

let w: Grid
beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.useFakeTimers()
  // Everything under the finger from x = 100 on is the second day.
  document.elementFromPoint = (x: number) => cell(w, x >= 100 ? 1 : 0, 22).element
})
afterEach(() => {
  w.unmount()
  vi.useRealTimers()
})

describe('AvailabilityPaintGrid', () => {
  it('names each hour, those after midnight by the next date', () => {
    w = mountGrid(['0-22'])
    expect(cell(w, 0, 22).attributes('aria-label')).toBe('Wed, Dec 23, 22:00')
    expect(cell(w, 0, 0).attributes('aria-label')).toBe('Thu, Dec 24, 00:00')
    expect(cell(w, 0, 22).attributes('aria-pressed')).toBe('true')
    expect(w.get('button[aria-label="Wed, Dec 23, whole day"]').attributes('aria-pressed')).toBe(
      'mixed',
    )
  })

  it('paints with the mouse from the press on, and the click after it adds nothing', async () => {
    w = mountGrid()
    await pointer(w, 'pointerdown', cell(w, 0, 22), 0, 'mouse')
    await pointer(w, 'pointermove', cell(w, 0, 22), 100, 'mouse')
    await pointer(w, 'pointerup', cell(w, 0, 22), 100, 'mouse')
    await pressedClick(w, cell(w, 0, 22))
    expect(on(w)).toEqual(['0-22', '1-22'])
  })

  it('lets a finger scroll without changing anything', async () => {
    w = mountGrid(['0-23'])
    await pointer(w, 'pointerdown', cell(w, 0, 22), 0, 'touch')
    await pointer(w, 'pointermove', cell(w, 0, 22), 30, 'touch')
    vi.advanceTimersByTime(1000)
    await pointer(w, 'pointermove', cell(w, 0, 22), 100, 'touch')
    await pointer(w, 'pointercancel', cell(w, 0, 22), 100, 'touch')
    expect(on(w)).toEqual(['0-23'])
  })

  it('toggles one hour on a tap', async () => {
    w = mountGrid()
    await pointer(w, 'pointerdown', cell(w, 0, 22), 0, 'touch')
    await pointer(w, 'pointerup', cell(w, 0, 22), 0, 'touch')
    await pressedClick(w, cell(w, 0, 22))
    expect(on(w)).toEqual(['0-22'])
  })

  it('paints once a finger has rested on an hour, and holds the page still', async () => {
    w = mountGrid()
    const touchMove = () => {
      const e = new Event('touchmove', { bubbles: true, cancelable: true })
      cell(w, 0, 22).element.dispatchEvent(e)
      return e.defaultPrevented
    }
    await pointer(w, 'pointerdown', cell(w, 0, 22), 0, 'touch')
    expect(touchMove()).toBe(false)
    vi.advanceTimersByTime(400)
    expect(touchMove()).toBe(true)
    await pointer(w, 'pointermove', cell(w, 0, 22), 100, 'touch')
    await pointer(w, 'pointerup', cell(w, 0, 22), 100, 'touch')
    expect(on(w)).toEqual(['0-22', '1-22'])
  })

  it('is one tab stop that the arrow keys move', async () => {
    w = mountGrid()
    const stops = () => w.findAll('[data-cell][tabindex="0"]')
    expect(stops()).toHaveLength(1)
    cell(w, 0, 22).element.focus()
    await cell(w, 0, 22).trigger('keydown', { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(cell(w, 0, 22).element)
    await cell(w, 0, 22).trigger('keydown', { key: 'ArrowDown' })
    await cell(w, 0, 23).trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(cell(w, 1, 23).element)
    expect(stops().map((s) => s.attributes('data-hour'))).toEqual(['23'])

    // Space arrives as a click without a pointer.
    await cell(w, 1, 23).trigger('click')
    expect(on(w)).toEqual(['1-23'])
  })
})
