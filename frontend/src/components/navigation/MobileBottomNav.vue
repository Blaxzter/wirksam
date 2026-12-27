<script setup lang="ts">
import { type Component, computed, ref } from 'vue'

import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  BookCheck,
  CalendarCheck,
  CalendarCog,
  CalendarDays,
  CalendarRange,
  House,
  Map as MapIcon,
  Menu,
  Share2,
  Sparkles,
  Ticket,
  UsersRound,
} from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import { useAuthStore } from '@/stores/auth'
import { useNotificationStore } from '@/stores/notification'

import { useChangelogStatus } from '@/composables/useChangelogStatus'

import BottomNavTab from '@/components/navigation/BottomNavTab.vue'
import MoreSheet from '@/components/navigation/MoreSheet.vue'
import type { MoreItem } from '@/components/navigation/MoreSheet.vue'

import { manageRoute } from '@/lib/areas'
import { canUseSharedLists } from '@/lib/shared-lists'

const { t } = useI18n()
const route = useRoute()
const authStore = useAuthStore()
const notificationStore = useNotificationStore()
const { hasNewVersions } = useChangelogStatus()

const moreOpen = ref(false)

const showTeams = computed(() => {
  const event = authStore.selectedEvent
  if (!event) return false
  return (event.team_count ?? 0) > 0 || authStore.canManageEvent(event.id)
})
/** Team requests this user may decide in the selected event. */
const teamRequestCount = computed(() => authStore.selectedEvent?.pending_team_request_count ?? 0)
/** Same rule as the sidebar: the selected event's admin area, for whoever runs it. */
const canManageSelected = computed(() => {
  const event = authStore.selectedEvent
  return !!event && authStore.canManageEvent(event.id)
})
/** Join requests waiting in the selected event; only counted for its admins. */
const joinRequestCount = computed(() =>
  canManageSelected.value ? (authStore.selectedEvent?.pending_request_count ?? 0) : 0,
)
/**
 * Everything in the sheet that waits on a decision. Not the registrations: the
 * platform is reached from the avatar, which has a dot of its own for them.
 */
const waitingCount = computed(() => teamRequestCount.value + joinRequestCount.value)

/**
 * Every page the desktop sidebar offers that the tabs do not, in the
 * sidebar's groups. Phones have no sidebar, so this sheet is the one place for
 * pages; the avatar menu in the header keeps only what is about the user
 * (account, notifications, theme, sign out), as on desktop.
 */
const moreGroups = computed<MoreItem[][]>(() => {
  // Home is a tab of its own, so the event group starts empty; it is never
  // empty in the end, because availability and change-event always follow.
  const event: MoreItem[] = []
  // Same rule as the sidebar: once a task earns vouchers or takes them.
  const selected = authStore.selectedEvent
  if ((selected?.voucher_task_count ?? 0) > 0 || (selected?.voucher_point_count ?? 0) > 0) {
    event.push({
      routeName: 'my-vouchers',
      labelKey: 'navigation.sidebar.items.vouchers.label',
      icon: Ticket,
    })
  }
  // Same rule as the sidebar: once the event has a team, or for whoever could
  // create the first one.
  if (showTeams.value) {
    event.push({
      routeName: 'teams',
      labelKey: 'teams.nav.label',
      icon: UsersRound,
      badge: teamRequestCount.value,
    })
  }
  // Same rule as the sidebar: for whoever runs the event or is in charge of
  // one of its tasks.
  if (canUseSharedLists(selected)) {
    event.push({
      routeName: 'shared-lists',
      labelKey: 'navigation.sidebar.items.sharedLists.label',
      icon: Share2,
    })
  }
  // Same rule as the sidebar: only once the event has a plan with a picture.
  if ((authStore.selectedEvent?.venue_plan_count ?? 0) > 0) {
    event.push({
      routeName: 'event-map',
      labelKey: 'navigation.sidebar.items.venueMap.label',
      icon: MapIcon,
    })
  }
  event.push(
    {
      routeName: 'availability',
      labelKey: 'navigation.sidebar.items.availability.label',
      icon: CalendarCheck,
    },
    {
      routeName: 'select-event',
      labelKey: 'duties.selectEvent.changeEvent',
      icon: ArrowLeftRight,
      to: { name: 'select-event', query: { mode: 'switch' } },
    },
  )

  const organise: MoreItem[] = []
  if (selected && canManageSelected.value) {
    const waiting = joinRequestCount.value
    organise.push({
      routeName: 'manage-overview',
      to: manageRoute(selected.id),
      labelKey: 'navigation.sidebar.items.eventSettings.label',
      icon: CalendarCog,
      badge: waiting,
      badgeLabel: t('areas.event.requests', { count: waiting }, waiting),
    })
  }
  if (authStore.isManager) {
    organise.push(
      { routeName: 'my-events', labelKey: 'admin.events.title', icon: CalendarRange },
      { routeName: 'reporting', labelKey: 'admin.reporting.title', icon: BarChart3 },
    )
  }

  const app: MoreItem[] = [
    {
      routeName: 'changelog',
      labelKey: 'changelog.title',
      icon: Sparkles,
      dot: hasNewVersions.value,
    },
  ]
  return [event, organise, app].filter((group) => group.length > 0)
})

const moreRoutes = computed(() => new Set(moreGroups.value.flat().map((item) => item.routeName)))

type Tab = 'home' | 'tasks' | 'bookings' | 'inbox' | 'more'

/** The four tabs that are plain links; "More" is a button and comes last. */
const linkTabs: {
  id: Exclude<Tab, 'more'>
  routeName: string
  labelKey: string
  icon: Component
}[] = [
  { id: 'home', routeName: 'home', labelKey: 'navigation.mobileBottomNav.home', icon: House },
  {
    id: 'tasks',
    routeName: 'tasks',
    labelKey: 'navigation.mobileBottomNav.tasks',
    icon: CalendarDays,
  },
  {
    id: 'bookings',
    routeName: 'my-bookings',
    labelKey: 'navigation.mobileBottomNav.bookings',
    icon: BookCheck,
  },
  {
    id: 'inbox',
    routeName: 'notifications',
    labelKey: 'navigation.mobileBottomNav.inbox',
    icon: Bell,
  },
]

const TASK_ROUTES = new Set([
  'tasks',
  'task-create',
  'task-edit',
  'task-detail',
  'task-add-shifts',
  'event-print',
])
const BOOKING_ROUTES = new Set(['my-bookings', 'booking-detail'])
const INBOX_ROUTES = new Set(['notifications'])
// The redeem page and the list wizard are not entries of their own in the
// sheet, so `moreRoutes` alone would leave them with no tab lit.
const VOUCHER_ROUTES = new Set(['my-vouchers', 'voucher-redeem'])
const SHARED_LIST_ROUTES = new Set([
  'shared-lists',
  'shared-list-create',
  'shared-list-detail',
  'shared-list-edit',
])
// Neither are these: they open from the event list, the picker and the account
// menu, and belong with the rest of "everything else".
const OTHER_MORE_ROUTES = new Set([
  'event-create',
  'event-clone',
  'settings',
  'notification-preferences',
])

const activeTab = computed<Tab | null>(() => {
  const name = typeof route.name === 'string' ? route.name : ''
  if (name === 'home') return 'home'
  if (TASK_ROUTES.has(name)) return 'tasks'
  if (BOOKING_ROUTES.has(name)) return 'bookings'
  if (INBOX_ROUTES.has(name)) return 'inbox'
  if (VOUCHER_ROUTES.has(name)) return 'more'
  if (SHARED_LIST_ROUTES.has(name)) return 'more'
  if (OTHER_MORE_ROUTES.has(name)) return 'more'
  if (moreRoutes.value.has(name)) return 'more'
  return null
})

const moreLit = computed(() => activeTab.value === 'more' || moreOpen.value)
/** Something to decide outranks something new to read. */
const moreDot = computed(() => {
  if (waitingCount.value > 0) return 'waiting'
  return hasNewVersions.value ? 'new' : undefined
})

const notificationDisplayCount = computed(() => {
  if (!notificationStore.hasUnread) return undefined
  if (notificationStore.unreadCount > 99) return '99+'
  return notificationStore.unreadCount.toString()
})
</script>

<template>
  <nav
    data-testid="mobile-bottom-nav"
    class="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    :aria-label="t('navigation.sidebar.label')"
  >
    <BottomNavTab
      v-for="tab in linkTabs"
      :key="tab.id"
      :to="{ name: tab.routeName }"
      :label="t(tab.labelKey)"
      :icon="tab.icon"
      :active="activeTab === tab.id"
      :badge="tab.id === 'inbox' ? notificationDisplayCount : undefined"
      :data-testid="`mobile-nav-${tab.id}`"
    />
    <BottomNavTab
      :label="t('navigation.mobileBottomNav.more')"
      :icon="Menu"
      :active="moreLit"
      :dot="moreDot"
      data-testid="mobile-nav-more"
      :aria-expanded="moreOpen"
      :aria-label="
        waitingCount > 0
          ? t('navigation.mobileBottomNav.moreWaiting', { count: waitingCount }, waitingCount)
          : undefined
      "
      @click="moreOpen = true"
    />
  </nav>

  <MoreSheet
    v-model:open="moreOpen"
    :title="t('navigation.mobileBottomNav.more')"
    :description="t('navigation.mobileBottomNav.moreDescription')"
    :groups="moreGroups"
  />
</template>
