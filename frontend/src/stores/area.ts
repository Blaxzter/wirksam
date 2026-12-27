import { computed, ref, shallowRef } from 'vue'

import { defineStore } from 'pinia'
import type { RouteLocationNormalizedLoaded, RouteLocationRaw } from 'vue-router'

import { useAuthStore } from '@/stores/auth'

import type { EventRead } from '@/client/types.gen'
import { type Area, areaOf } from '@/lib/areas'

const STORAGE_KEY = 'wirksam-areas'

/** What the open page of the event area knows about its event, for the menus around it. */
export interface ManagedEvent {
  eventId: string
  event: EventRead | null
  waiting: number
  usesVouchers: boolean
}

/** Why there is no event to name: it does not exist, or it did not load. */
export type EventProblem = 'missing' | 'failed'

/** Where somebody has been, as full paths. */
interface Trail {
  /** The last everyday page that is worth going back to. */
  appPath: string | null
  /** The platform page the event area was opened from; null: from the app. */
  platformPath: string | null
  /** The page open last, to tell a reload from an address opened directly. */
  lastPath: string | null
}

const NO_TRAIL: Trail = { appPath: null, platformPath: null, lastPath: null }

/** Kept for the tab, so a reload does not forget the way back. */
function readTrail(profileId: string): Trail {
  try {
    const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null')
    if (stored?.profileId !== profileId) return NO_TRAIL
    const path = (value: unknown) => (typeof value === 'string' ? value : null)
    return {
      appPath: path(stored.appPath),
      platformPath: path(stored.platformPath),
      lastPath: path(stored.lastPath),
    }
  } catch {
    // Site data is blocked, or not ours.
    return NO_TRAIL
  }
}

function writeTrail(profileId: string, trail: Trail) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ profileId, ...trail }))
  } catch {
    // Site data is blocked: the way back then lasts until the next reload.
  }
}

/**
 * The admin areas' memory: which event is being managed, and which page "Back"
 * leads to. `PostAuthLayout` feeds it every route; `EventManageView` publishes
 * the event it has loaded, so the menus need no request of their own and can
 * name an event that is not the selected one.
 */
export const useAreaStore = defineStore('area', () => {
  const authStore = useAuthStore()

  const currentArea = ref<Area | null>(null)
  const managedEventId = ref<string | null>(null)
  const published = shallowRef<ManagedEvent | null>(null)
  const reported = shallowRef<{ eventId: string; problem: EventProblem } | null>(null)
  const trail = shallowRef<Trail>(NO_TRAIL)
  /** Whose trail this is: another account on the same tab starts afresh. */
  let owner: string | null = null
  /** The area of the page before this one; undefined: this is the tab's first. */
  let previousArea: Area | null | undefined
  /** The page before this one, by its place in the tab's history. */
  let previousPosition: number | undefined
  /** Per event, what `platformPath` was when it was last managed. */
  const origins = new Map<string, string | null>()

  /** `position` is the page's place in the tab's history, from the router's `history.state`. */
  function remember(route: RouteLocationNormalizedLoaded, position?: number) {
    // The layout still sees the route it is being left for (sign-in, print).
    if (route.matched[0]?.name !== 'postauth-layout') return

    const area = areaOf(route)
    const { eventId } = route.params
    currentArea.value = area
    managedEventId.value = area === 'event' && typeof eventId === 'string' ? eventId : null

    const profileId = authStore.profile?.id ?? null
    if (!profileId) return
    if (profileId !== owner) {
      owner = profileId
      published.value = null
      trail.value = readTrail(profileId)
      previousArea = undefined
      previousPosition = undefined
      origins.clear()
    }

    const path = route.fullPath
    const next = { ...trail.value, lastPath: path }
    if (!area && !route.meta.noReturn) next.appPath = path
    if (managedEventId.value) {
      const id = managedEventId.value
      // The browser's Back returns to a visit, so its way out is still the one
      // it had, whatever page was looked at in between.
      const wentBack =
        position !== undefined && previousPosition !== undefined && position < previousPosition
      const reloaded = previousArea === undefined && trail.value.lastPath === path
      if (previousArea !== 'event' && !reloaded) {
        next.platformPath = previousArea === 'platform' ? trail.value.lastPath : null
        if (wentBack) next.platformPath = origins.get(id) ?? next.platformPath
      }
      origins.set(id, next.platformPath)
    }
    previousArea = area
    previousPosition = position
    trail.value = next
    writeTrail(profileId, next)
  }

  function publish(value: ManagedEvent) {
    // A page on its way out whose answer comes late must not push the open one out.
    const openIsPublished = published.value?.eventId === managedEventId.value
    if (openIsPublished && value.eventId !== managedEventId.value) return
    published.value = value
    reported.value = null
  }

  /** The page could not get its event: the menus stop waiting for a name. */
  function report(eventId: string, problem: EventProblem) {
    if (eventId === managedEventId.value) reported.value = { eventId, problem }
  }

  function unpublish(eventId: string) {
    if (published.value?.eventId === eventId) published.value = null
    if (reported.value?.eventId === eventId) reported.value = null
  }

  const publishedHere = computed(() =>
    published.value?.eventId === managedEventId.value ? published.value : null,
  )
  /** Stands in until the page has loaded, and only for the event it really is. */
  const selectedHere = computed(() => {
    const selected = authStore.selectedEvent
    return selected && selected.id === managedEventId.value ? selected : null
  })

  const problem = computed(() =>
    reported.value?.eventId === managedEventId.value ? reported.value.problem : null,
  )
  const managedEvent = computed(() =>
    problem.value === 'missing' ? null : (publishedHere.value?.event ?? selectedHere.value),
  )
  const waiting = computed(
    () => publishedHere.value?.waiting ?? selectedHere.value?.pending_request_count ?? 0,
  )
  const usesVouchers = computed(
    () =>
      publishedHere.value?.usesVouchers ??
      ((selectedHere.value?.voucher_task_count ?? 0) > 0 ||
        (selectedHere.value?.voucher_point_count ?? 0) > 0),
  )

  const appPath = computed(() => trail.value.appPath)
  const backTo = computed<{ kind: 'app' | 'platform'; to: RouteLocationRaw }>(() => {
    const { platformPath } = trail.value
    // Never from the platform into an event's area: the two links would send
    // somebody back and forth.
    if (currentArea.value === 'event' && platformPath) return { kind: 'platform', to: platformPath }
    return { kind: 'app', to: trail.value.appPath ?? { name: 'home' } }
  })

  return {
    managedEventId: computed(() => managedEventId.value),
    managedEvent,
    problem,
    waiting,
    usesVouchers,
    appPath,
    backTo,
    remember,
    publish,
    report,
    unpublish,
  }
})
