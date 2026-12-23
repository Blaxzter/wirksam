// @vitest-environment jsdom
/**
 * The contract module both ends of the tour talk through: what is on offer, and
 * the window events that start and stop a track.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  TOUR_RESTART_EVENT,
  TOUR_STOP_EVENT,
  declineTour,
  endTour,
  offerTour,
  offeredTrack,
  requestTour,
} from '@/tour/offer'

beforeEach(() => {
  // The module is a singleton with module-level state, so a case that ends
  // mid-offer would hand the next one a question already on screen.
  declineTour()
})

afterEach(() => {
  declineTour()
})

describe('tour offer', () => {
  it('puts a track on offer, and takes it back when the visitor declines', () => {
    offerTour('manager')
    expect(offeredTrack.value).toBe('manager')

    declineTour()
    expect(offeredTrack.value).toBeNull()
  })

  it('asks the engine for the track', () => {
    const listener = vi.fn()
    window.addEventListener(TOUR_RESTART_EVENT, listener)
    offerTour('manager')

    requestTour('manager')

    expect(offeredTrack.value).toBeNull()
    expect(listener).toHaveBeenCalledOnce()
    const event = listener.mock.calls[0][0] as CustomEvent<{ track?: string }>
    expect(event.detail.track).toBe('manager')
    window.removeEventListener(TOUR_RESTART_EVENT, listener)
  })

  it('wipes the slate for a second demo in the same tab', () => {
    const listener = vi.fn()
    window.addEventListener(TOUR_STOP_EVENT, listener)
    offerTour('helper')

    endTour()

    expect(offeredTrack.value).toBeNull()
    expect(listener).toHaveBeenCalledOnce()
    window.removeEventListener(TOUR_STOP_EVENT, listener)
  })

  it('can be asked for a tour that was never offered', () => {
    // The demo banner's "restart the tour", which never goes through an offer.
    const listener = vi.fn()
    window.addEventListener(TOUR_RESTART_EVENT, listener)

    requestTour('helper')

    expect(offeredTrack.value).toBeNull()
    expect(listener).toHaveBeenCalledOnce()
    window.removeEventListener(TOUR_RESTART_EVENT, listener)
  })
})
