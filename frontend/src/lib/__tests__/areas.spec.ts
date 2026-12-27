import { describe, expect, it } from 'vitest'
import { type RouteLocationNormalized, createMemoryHistory, createRouter } from 'vue-router'

import {
  type AreaAccess,
  MANAGE_SECTIONS,
  type ManageSection,
  areaOf,
  areaRedirect,
  manageRoute,
  staysInEventArea,
} from '@/lib/areas'
import { createRoutes } from '@/router/routes'

/**
 * Old addresses of the event settings are in mails, push messages and
 * bookmarks. Every one of them has to end on the page of whoever opens it.
 */

const router = createRouter({ history: createMemoryHistory(), routes: createRoutes(() => true) })
const at = (path: string) => router.resolve(path) as unknown as RouteLocationNormalized

const organiser: AreaAccess = { canManage: (id) => id === 'e1', selectedEventId: 'e1' }
const member: AreaAccess = { canManage: () => false, selectedEventId: 'e1' }
/** Says yes to anything, as the store does for the platform role, even to no event at all. */
const superadmin: AreaAccess = { canManage: () => true, selectedEventId: null }

/** Where the address ends up, as an address again; null: it stays. */
function leadsTo(path: string, access: AreaAccess): string | null {
  const target = areaRedirect(at(path), access)
  if (!target) return null
  // The router decides whether it replaces: said here, a followed link would
  // overwrite the page it was on. See `router/__tests__/history.spec.ts`.
  expect(target).not.toHaveProperty('replace')
  return router.resolve(target).fullPath
}

describe('an old address of the event settings', () => {
  const OLD: [path: string, organiser: string][] = [
    ['/app/event-settings/e1', '/app/manage/e1/details'],
    ['/app/event-settings/e1?tab=details', '/app/manage/e1/details'],
    ['/app/event-settings/e1?tab=nonsense', '/app/manage/e1/details'],
    ['/app/event-settings/e1?tab=people&tab=map', '/app/manage/e1/details'],
    ['/app/event-settings/e1?tab=people', '/app/manage/e1/people'],
    ['/app/event-settings/e1?tab=managers', '/app/manage/e1/people'],
    ['/app/event-settings/e1?tab=vouchers', '/app/manage/e1/vouchers'],
    ['/app/event-settings/e1?tab=locations', '/app/manage/e1/locations'],
    ['/app/event-settings/e1?tab=map', '/app/manage/e1/map'],
    ['/app/event-settings', '/app/manage/e1/details'],
    ['/app/event-settings?tab=people', '/app/manage/e1/people'],
  ]

  it.each(OLD)('%s opens the admin area for whoever runs the event', (path, target) => {
    expect(leadsTo(path, organiser)).toBe(target)
  })

  it.each(OLD)('%s stays for everybody else', (path) => {
    expect(leadsTo(path, member)).toBeNull()
  })

  it('leads to the teams page for both, with the team it names', () => {
    for (const access of [organiser, member]) {
      expect(leadsTo('/app/event-settings/e1?tab=teams', access)).toBe('/app/teams/e1')
      expect(leadsTo('/app/event-settings/e1?tab=teams&team=t1', access)).toBe(
        '/app/teams/e1?team=t1',
      )
      expect(leadsTo('/app/event-settings?tab=teams', access)).toBe('/app/teams/e1')
    }
    expect(
      leadsTo('/app/event-settings?tab=teams', { canManage: () => false, selectedEventId: null }),
    ).toBe('/app/teams')
  })

  it('keeps the rest of the query and the hash', () => {
    expect(leadsTo('/app/event-settings/e1?tab=people&from=mail#requests', organiser)).toBe(
      '/app/manage/e1/people?from=mail#requests',
    )
  })

  it('stays without an id and without a selected event, even for a superadmin', () => {
    expect(leadsTo('/app/event-settings', superadmin)).toBeNull()
  })
})

describe('a page of the event area', () => {
  const PAGES = MANAGE_SECTIONS.map((section) => [section] as const)

  it.each(PAGES)('%s opens for whoever runs the event', (section) => {
    const path = router.resolve(manageRoute('e1', section)).fullPath
    expect(leadsTo(path, organiser)).toBeNull()
    expect(leadsTo(path, superadmin)).toBeNull()
  })

  it.each(PAGES.filter(([section]) => section !== 'people'))(
    "%s sends everybody else to the members' page",
    (section) => {
      const path = router.resolve(manageRoute('e1', section)).fullPath
      expect(leadsTo(path, member)).toBe('/app/event-settings/e1')
    },
  )

  it('people sends them to the people there, with query and hash', () => {
    expect(leadsTo('/app/manage/e1/people', member)).toBe('/app/event-settings/e1?tab=people')
    expect(leadsTo('/app/manage/e1/people?from=mail#m1', member)).toBe(
      '/app/event-settings/e1?from=mail&tab=people#m1',
    )
  })

  it('goes by the event in the address, not by the selected one', () => {
    expect(leadsTo('/app/manage/e2', organiser)).toBe('/app/event-settings/e2')
  })
})

describe.each([
  ['somebody who runs the event', organiser],
  ['a member', member],
  ['a superadmin', superadmin],
])('for %s', (_who, access) => {
  it('no address is sent round in a circle', () => {
    for (const path of [
      '/app/event-settings',
      '/app/event-settings/e1',
      '/app/event-settings/e2?tab=people',
      '/app/manage/e1',
      '/app/manage/e2/people',
    ]) {
      const target = areaRedirect(at(path), access)
      if (target) expect(leadsTo(router.resolve(target).fullPath, access), path).toBeNull()
    }
  })

  it.each(['/app/home', '/app/teams/e2', '/app/events', '/app/admin', '/app/admin/users'])(
    'leaves %s alone',
    (path) => {
      expect(leadsTo(path, access)).toBeNull()
    },
  )
})

describe('manageRoute', () => {
  it('opens the overview unless told otherwise', () => {
    expect(manageRoute('e1')).toEqual({ name: 'manage-overview', params: { eventId: 'e1' } })
    expect(router.resolve(manageRoute('e1')).fullPath).toBe('/app/manage/e1')
    expect(router.resolve(manageRoute('e1', 'people', { from: 'mail' })).fullPath).toBe(
      '/app/manage/e1/people?from=mail',
    )
  })

  it('has a page for every section', () => {
    for (const section of MANAGE_SECTIONS satisfies readonly ManageSection[]) {
      expect(at(router.resolve(manageRoute('e1', section)).fullPath).meta.section).toBe(section)
    }
  })
})

describe('areaOf', () => {
  it('knows the three levels', () => {
    expect(areaOf(at('/app/home'))).toBeNull()
    expect(areaOf(at('/app/event-settings/e1'))).toBeNull()
    expect(areaOf(at('/app/manage/e1/map'))).toBe('event')
    expect(areaOf(at('/app/admin/events'))).toBe('platform')
  })
})

describe('staysInEventArea', () => {
  it.each([
    ['/app/manage/e1/people', '/app/manage/e1/details', true],
    ['/app/manage/e1', '/app/manage/e1/vouchers', true],
    ['/app/manage/e2/details', '/app/manage/e1/details', false],
    ['/app/event-settings/e1', '/app/manage/e1/details', false],
    ['/app/manage/e1/details', '/app/teams/e1', false],
    ['/app/admin', '/app/admin/users', false],
  ])('to %s from %s: %s', (to, from, stays) => {
    expect(staysInEventArea(at(to), at(from))).toBe(stays)
  })
})
