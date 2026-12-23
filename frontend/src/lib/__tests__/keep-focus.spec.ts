// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { rememberPlace } from '@/lib/keep-focus'

const byId = (id: string) => document.getElementById(id)!
/** MutationObserver callbacks run as microtasks. */
const settled = () => Promise.resolve()

beforeEach(() => {
  document.body.innerHTML = `
    <main>
      <h1 id="page">Reception</h1>
      <section id="shifts">
        <h2 id="title">Shifts</h2>
        <div id="day"><h3 id="monday">Monday</h3><button id="bin">Delete</button></div>
      </section>
      <button id="other">Other</button>
    </main>`
  byId('bin').focus()
})

afterEach(() => vi.useRealTimers())

describe('rememberPlace', () => {
  it('goes to the heading of the closest section left once the control is gone', async () => {
    const stop = rememberPlace(byId('bin'))()
    byId('bin').remove()
    await settled()
    expect(document.activeElement).toBe(byId('monday'))
    stop()
  })

  it('climbs past a section that went too', async () => {
    const stop = rememberPlace(byId('bin'))()
    byId('day').remove()
    await settled()
    expect(document.activeElement).toBe(byId('title'))
    stop()
  })

  it('passes over a heading that cannot take focus', async () => {
    const stop = rememberPlace(byId('bin'))()
    // What a browser does for a hidden element; jsdom would focus it.
    byId('monday').focus = () => {}
    byId('bin').remove()
    await settled()
    expect(document.activeElement).toBe(byId('title'))
    stop()
  })

  it('starts from a heading that held the control itself', async () => {
    byId('monday').append(byId('bin'))
    byId('bin').focus()
    const stop = rememberPlace(byId('bin'))()
    byId('bin').remove()
    await settled()
    expect(document.activeElement).toBe(byId('monday'))
    stop()
  })

  it('works when the control was already gone as the watch starts', () => {
    const watch = rememberPlace(byId('bin'))
    byId('bin').remove()
    watch()()
    expect(document.activeElement).toBe(byId('monday'))
  })

  it('takes focus from nothing, and leaves a control that stayed alone', async () => {
    const stop = rememberPlace(byId('bin'))()
    byId('other').focus()
    byId('bin').remove()
    await settled()
    expect(document.activeElement).toBe(byId('other'))
    stop()

    byId('other').blur()
    const again = rememberPlace(byId('other'))()
    byId('title').textContent = 'Shifts (2)'
    await settled()
    expect(document.activeElement).toBe(document.body)
    again()
  })

  it('stops once the user goes on, or after a while', async () => {
    rememberPlace(byId('bin'))()
    document.dispatchEvent(new Event('pointerdown'))
    byId('bin').remove()
    await settled()
    expect(document.activeElement).toBe(document.body)

    vi.useFakeTimers()
    byId('other').focus()
    rememberPlace(byId('other'))()
    vi.advanceTimersByTime(10_000)
    byId('other').remove()
    await settled()
    expect(document.activeElement).toBe(document.body)
  })

  it('does nothing without a control', () => {
    expect(() => rememberPlace(null)()()).not.toThrow()
    expect(() => rememberPlace(document.body)()()).not.toThrow()
  })
})
