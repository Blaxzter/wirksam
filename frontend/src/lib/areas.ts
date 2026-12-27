import type {
  LocationQueryRaw,
  LocationQueryValue,
  RouteLocationNamedRaw,
  RouteLocationNormalized,
  RouteLocationRaw,
  RouteMeta,
} from 'vue-router'

/**
 * The two admin areas next to the everyday app: one event's
 * (`/app/manage/:eventId`) and the platform's (`/app/admin`). A route says
 * which one it belongs to through `meta.area`.
 */
export type Area = 'event' | 'platform'

export const MANAGE_SECTIONS = [
  'overview',
  'people',
  'details',
  'hours',
  'vouchers',
  'locations',
  'map',
] as const
export type ManageSection = (typeof MANAGE_SECTIONS)[number]

export function areaOf(route: { meta: RouteMeta }): Area | null {
  return route.meta.area ?? null
}

function managePage(
  eventId: string,
  section: ManageSection,
  query?: LocationQueryRaw,
): RouteLocationNamedRaw {
  return { name: `manage-${section}`, params: { eventId }, ...(query && { query }) }
}

/**
 * A page of the event area. Every link into it goes through here, with a real
 * id: a `manage-*` route without one throws instead of falling back.
 */
export function manageRoute(
  eventId: string,
  section: ManageSection = 'overview',
  query?: LocationQueryRaw,
): RouteLocationRaw {
  return managePage(eventId, section, query)
}

/** Where an event opens from a list: its area for whoever runs it, the members' page for the rest. */
export function eventPage(event: { id: string; can_manage: boolean }): RouteLocationRaw {
  if (event.can_manage) return manageRoute(event.id)
  return { name: 'event-settings', params: { eventId: event.id } }
}

/** Same event, still in its area: forms stay mounted, so nothing typed is lost. */
export function staysInEventArea(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized,
): boolean {
  return (
    areaOf(to) === 'event' && areaOf(from) === 'event' && to.params.eventId === from.params.eventId
  )
}

export interface AreaAccess {
  canManage: (eventId: string) => boolean
  selectedEventId: string | null
}

/** The page an old `?tab=` of the event settings became ("managers" is the oldest name of People). */
function sectionOfTab(tab: LocationQueryValue | LocationQueryValue[] | undefined): ManageSection {
  if (tab === 'people' || tab === 'managers') return 'people'
  if (tab === 'vouchers' || tab === 'locations' || tab === 'map') return tab
  return 'details'
}

/**
 * Where an old address, or an area this person may not enter, really leads;
 * null: let it through.
 *
 * `/app/event-settings` stays the members' page and is what mails, push
 * messages and bookmarks point at, so whoever runs the event is sent on to its
 * area, and whoever does not is sent back from there. The two directions ask
 * the same question, so they can never send anybody in a circle.
 *
 * Says nothing about `replace`: a redirect takes that over from the navigation
 * it answers, and one that insisted on it would wipe out the page a link was
 * followed from. Only the browser's own Back needs it (`router/index.ts`).
 */
export function areaRedirect(
  to: RouteLocationNormalized,
  access: AreaAccess,
): RouteLocationNamedRaw | null {
  const param = to.params.eventId
  const given = typeof param === 'string' && param ? param : null
  const { tab, ...query } = to.query
  const { hash } = to

  if (to.name === 'event-settings') {
    const eventId = given ?? access.selectedEventId
    // Teams have a page of their own, for members and organisers alike; a
    // `?team=` goes along with the rest of the query.
    if (tab === 'teams') {
      return { name: 'teams', params: eventId ? { eventId } : {}, query, hash }
    }
    // Asked only with an id: a superadmin "manages" even no event at all.
    if (!eventId || !access.canManage(eventId)) return null
    return { ...managePage(eventId, sectionOfTab(tab), query), hash }
  }

  if (areaOf(to) === 'event' && given && !access.canManage(given)) {
    return {
      name: 'event-settings',
      params: { eventId: given },
      query: to.meta.section === 'people' ? { ...query, tab: 'people' } : query,
      hash,
    }
  }

  return null
}
