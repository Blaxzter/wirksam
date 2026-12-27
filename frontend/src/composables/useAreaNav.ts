import { type ComputedRef, computed } from 'vue'

import {
  CalendarSearch,
  Clock,
  Gauge,
  LayoutDashboard,
  type LucideIcon,
  Map as MapIcon,
  MapPin,
  Pencil,
  ScrollText,
  Ticket,
  Users,
} from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { type RouteLocationRaw, useRoute } from 'vue-router'

import { useAdminBadgeStore } from '@/stores/adminBadge'
import { useAreaStore } from '@/stores/area'
import { useAuthStore } from '@/stores/auth'

import { type Area, MANAGE_SECTIONS, type ManageSection, areaOf, manageRoute } from '@/lib/areas'

export interface AreaNavItem {
  routeName: string
  to: RouteLocationRaw
  labelKey: string
  /** For the phone's bottom bar, where the full word does not fit. */
  shortLabelKey?: string
  icon: LucideIcon
  badge?: number
  /** What a screen reader hears for the count. */
  badgeLabel?: string
  active: boolean
}

const SECTION_ICONS: Record<ManageSection, LucideIcon> = {
  overview: LayoutDashboard,
  people: Users,
  details: Pencil,
  hours: Clock,
  vouchers: Ticket,
  locations: MapPin,
  map: MapIcon,
}

/**
 * The menu, the title and the way out of the admin area the page belongs to.
 * The only definition of both menus: the sidebar, the phone's bottom bar, the
 * top bar and the account menu all read it.
 */
export function useAreaNav(): {
  area: ComputedRef<Area | null>
  items: ComputedRef<AreaNavItem[]>
  /** `name: null` means the event is still loading; one that did not load is just "Event". */
  title: ComputedRef<{ name: string | null; word: string }>
  back: ComputedRef<{
    to: RouteLocationRaw
    label: string
    shortLabel: string
    hint: string | null
  }>
} {
  const { t } = useI18n()
  const route = useRoute()
  const areaStore = useAreaStore()
  const authStore = useAuthStore()
  const adminBadge = useAdminBadgeStore()

  const area = computed(() => areaOf(route))

  const eventItems = computed<AreaNavItem[]>(() => {
    const eventId = areaStore.managedEventId
    // An event that does not exist has no pages either.
    if (!eventId || areaStore.problem === 'missing') return []
    const { waiting } = areaStore
    return MANAGE_SECTIONS.flatMap((section) => {
      const routeName = `manage-${section}`
      const active = route.name === routeName
      // Whoever is on the page keeps its entry, or nothing would be lit.
      if (section === 'vouchers' && !areaStore.usesVouchers && !active) return []
      return {
        routeName,
        to: manageRoute(eventId, section),
        labelKey: `areas.event.nav.${section}`,
        icon: SECTION_ICONS[section],
        active,
        ...(section === 'people' && {
          badge: waiting,
          badgeLabel: t('areas.event.requests', { count: waiting }, waiting),
        }),
      }
    })
  })

  const platformItems = computed<AreaNavItem[]>(() => {
    const { pending } = adminBadge
    const page = (
      routeName: string,
      labelKey: string,
      icon: LucideIcon,
      more?: Partial<AreaNavItem>,
    ): AreaNavItem => ({
      routeName,
      to: { name: routeName },
      labelKey,
      icon,
      active: route.name === routeName,
      ...more,
    })
    return [
      page('admin-overview', 'adminPlatform.nav.overview', Gauge),
      page('admin-events', 'adminPlatform.nav.events', CalendarSearch, {
        shortLabelKey: 'areas.platform.short.events',
      }),
      page('admin-users', 'admin.users.title', Users, {
        badge: pending,
        badgeLabel: t('adminPlatform.nav.pending', { count: pending }, pending),
      }),
      page('admin-activity', 'adminPlatform.nav.activity', ScrollText, {
        shortLabelKey: 'areas.platform.short.activity',
      }),
    ]
  })

  const items = computed(() => {
    if (area.value === 'event') return eventItems.value
    return area.value === 'platform' ? platformItems.value : []
  })

  const title = computed(() => {
    if (area.value === 'platform') {
      return { name: t('areas.platform.title'), word: t('areas.platform.word') }
    }
    // A superadmin may open every event; say so where the event is not theirs.
    const eventId = areaStore.managedEventId
    const onlyAsAdmin =
      authStore.isAdmin && !!eventId && !authStore.managedEventIds.includes(eventId)
    return {
      name: areaStore.managedEvent?.name ?? (areaStore.problem ? t('areas.event.unnamed') : null),
      word: onlyAsAdmin ? t('areas.event.wordPlatformAdmin') : t('areas.event.word'),
    }
  })

  const back = computed(() => {
    const { kind, to } = areaStore.backTo
    const toPlatform = kind === 'platform'
    // The app shows the selected event, which need not be the one managed here.
    // One that is over does not open any more: the app asks for another then.
    const selected = authStore.selectedEvent?.is_expired ? null : authStore.selectedEvent
    const otherEvent =
      area.value === 'event' && !toPlatform && selected?.id !== areaStore.managedEventId
        ? selected
        : null
    return {
      to,
      label: toPlatform ? t('areas.back.toPlatform') : t('areas.back.toApp'),
      shortLabel: toPlatform ? t('areas.back.shortPlatform') : t('areas.back.shortApp'),
      hint: otherEvent ? t('areas.back.openThere', { name: otherEvent.name }) : null,
    }
  })

  return { area, items, title, back }
}
