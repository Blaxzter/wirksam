// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { RouteLocationNormalizedLoaded } from 'vue-router'

import router from '@/router'

/** Where a page starts: at its top, unless the visitor never left it. */

function scroll(to: string, from: string, saved: { left: number; top: number } | null = null) {
  const at = (path: string) => router.resolve(path) as unknown as RouteLocationNormalizedLoaded
  return router.options.scrollBehavior!(at(to), at(from), saved)
}

describe('scroll position', () => {
  it('starts a new page at its top', () => {
    expect(scroll('/app/teams', '/app/home')).toEqual({ top: 0 })
  })

  it('goes back to where the visitor was', () => {
    expect(scroll('/app/home', '/app/teams', { left: 0, top: 420 })).toEqual({ left: 0, top: 420 })
  })

  it('stays put when only the query changes', () => {
    expect(scroll('/app/teams?team=t1', '/app/teams')).toBe(false)
  })

  it('starts another tab of the same page at its top', () => {
    expect(scroll('/app/event-settings?tab=people', '/app/event-settings')).toEqual({ top: 0 })
  })

  it('starts a linked section below the sticky header, by its own scroll margin', () => {
    document.body.innerHTML = '<section id="features" style="scroll-margin-top: 144px"></section>'
    expect(scroll('/#features', '/guides')).toEqual({
      el: '#features',
      top: 144,
      behavior: 'smooth',
    })
    document.body.innerHTML = ''
    expect(scroll('/#features', '/guides')).toMatchObject({ el: '#features', top: 0 })
  })
})

describe('an unknown address', () => {
  it('is answered where it is', () => {
    expect(router.resolve('/no/such/page').name).toBe('unknown-address')
    expect(router.resolve('/404').name).toBe('not-found')
  })
})
