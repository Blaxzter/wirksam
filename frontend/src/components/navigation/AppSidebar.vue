<script setup lang="ts">
import { computed, nextTick, onMounted, useTemplateRef, watch } from 'vue'

import {
  BarChart3,
  Bell,
  BookCheck,
  CalendarCheck,
  CalendarCog,
  CalendarDays,
  CalendarRange,
  CalendarSearch,
  ChevronsUpDown,
  Gauge,
  House,
  Lock,
  Map as MapIcon,
  ScrollText,
  Share2,
  ShieldCheck,
  Ticket,
  Users,
  UsersRound,
} from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { useAdminBadgeStore } from '@/stores/adminBadge'
import { useAuthStore } from '@/stores/auth'
import { useNotificationStore } from '@/stores/notification'
import { useSidebarStore } from '@/stores/sidebar'

import { useAdminBadgeAutoRefresh } from '@/composables/useAdminBadgeAutoRefresh'
import { useChangelogStatus } from '@/composables/useChangelogStatus'

import type { SidebarProps } from '@/components/ui/sidebar'
import {
  Sidebar,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'

import EventLogo from '@/components/events/EventLogo.vue'
import EventSwitcherMenu from '@/components/navigation/EventSwitcherMenu.vue'
import NavMain from '@/components/navigation/NavMain.vue'
import type { NavItem, NavSubItem } from '@/components/navigation/NavMain.vue'
import NavUser from '@/components/navigation/NavUser.vue'
import SidebarBrand from '@/components/navigation/SidebarBrand.vue'
import HintTooltip from '@/components/utils/HintTooltip.vue'

import { shiftHeadline } from '@/lib/dashboard'
import { canUseSharedLists } from '@/lib/shared-lists'

interface AppSidebarProps extends SidebarProps {
  open?: boolean
}

const props = withDefaults(defineProps<AppSidebarProps>(), {
  collapsible: 'icon',
  open: true,
})

const { t, locale } = useI18n()
const authStore = useAuthStore()
const sidebarStore = useSidebarStore()
const adminBadge = useAdminBadgeStore()
const notificationStore = useNotificationStore()

const notificationDisplayCount = computed(() => {
  if (notificationStore.unreadCount > 99) return '99+'
  return notificationStore.unreadCount.toString()
})

const showEventSwitcher = computed(() => authStore.profile?.show_event_switcher_in_nav ?? false)
const selectedEventName = computed(() => authStore.selectedEvent?.name ?? '')
const switcherLabel = computed(
  () => selectedEventName.value || t('navigation.sidebar.eventSwitcher.empty'),
)
const { isMobile, setOpenMobile, state } = useSidebar()
const router = useRouter()
const route = useRoute()
const appVersion = __APP_VERSION__
const { hasNewVersions } = useChangelogStatus()

onMounted(() => {
  sidebarStore.fetch()
})

/**
 * The task and booking lists start folded out, except for whoever runs an
 * event on a short screen: there the two of them pushed Teams, the map and the
 * management pages out of the menu's visible part.
 */
const tallScreen = useMediaQuery('(min-height: 1000px)')
const listsStartOpen = computed(() => !authStore.isManager || tallScreen.value)

/**
 * Bring the entry of the page you are on into view, once the menu knows it.
 * By `scrollTop`, not `scrollIntoView()`: that also moves the point the next
 * Tab starts from, and the keyboard would begin every page mid-menu, past the
 * skip link.
 */
const menu = useTemplateRef<HTMLElement>('menu')
const EDGE = 32
watch(
  [() => route.fullPath, () => sidebarStore.loaded],
  async () => {
    await nextTick()
    const entries = menu.value?.querySelectorAll('[data-active="true"]')
    const current = entries?.[entries.length - 1]
    if (!menu.value || !current) return
    const frame = menu.value.getBoundingClientRect()
    const box = current.getBoundingClientRect()
    if (box.top < frame.top + EDGE) menu.value.scrollTop += box.top - frame.top - EDGE
    else if (box.bottom > frame.bottom - EDGE) {
      menu.value.scrollTop += box.bottom - frame.bottom + EDGE
    }
  },
  { immediate: true },
)

useAdminBadgeAutoRefresh()

router.afterEach(() => {
  if (isMobile.value) {
    setOpenMobile(false)
  }
})

/**
 * Compute urgency badge variant for a task based on its next open shift.
 * - Within 15 min → destructive (red)
 * - Today → default (primary)
 * - Otherwise → secondary (neutral)
 */
function statusBadge(status: string): NavSubItem['badge'] {
  return {
    text: t(`duties.tasks.statuses.${status}`),
    tooltip: t('navigation.sidebar.badges.managersOnly'),
    variant: 'secondary',
  }
}

function eventBadge(
  openShifts: number,
  nextDate: string | null,
  nextTime: string | null,
): NavSubItem['badge'] | undefined {
  if (openShifts <= 0) return undefined

  const label = `${openShifts}`
  const tooltip = t('navigation.sidebar.badges.openShifts', { count: openShifts })
  if (!nextDate) return { text: label, tooltip, variant: 'outline' }

  const now = new Date()
  const slotDateTime = nextTime
    ? new Date(`${nextDate}T${nextTime}`)
    : new Date(`${nextDate}T23:59:59`)

  const diffMs = slotDateTime.getTime() - now.getTime()
  const diffMin = diffMs / 60_000

  if (diffMin <= 15 && diffMin > -60) return { text: label, tooltip, variant: 'destructive' }
  return { text: label, tooltip, variant: 'outline' }
}

/**
 * A task the viewer is in charge of: a shield, plus its open-shift count when
 * there is one. The sidebar lists these whether or not anything is still
 * open, so a fully booked one would otherwise have no badge at all. A draft
 * keeps its status text, with the shield in front. A screen reader hears what
 * the shield means too (`label`), not just "3" or "Entwurf".
 */
function inChargeBadge(openShifts: number, status?: string | null): NavSubItem['badge'] {
  const inCharge = t('navigation.sidebar.badges.inCharge')
  if (status && status !== 'published') {
    // "Only visible to organisers" would be wrong here: the viewer sees it.
    const text = t(`duties.tasks.statuses.${status}`)
    return {
      text,
      icon: ShieldCheck,
      tooltip: inCharge,
      label: `${text} · ${inCharge}`,
      variant: 'secondary',
    }
  }
  const tooltip =
    openShifts > 0
      ? `${inCharge} · ${t('navigation.sidebar.badges.openShifts', { count: openShifts }, openShifts)}`
      : inCharge
  return {
    text: openShifts > 0 ? `${openShifts}` : '',
    icon: ShieldCheck,
    tooltip,
    label: tooltip,
    variant: 'outline',
  }
}

/**
 * A task reserved for a team the viewer is not in: a lock where the count
 * would be. Its open shifts are not theirs to take, so neither the number nor
 * a red "starting soon" would help.
 */
function lockBadge(teamName: string | null | undefined): NavSubItem['badge'] {
  return {
    text: '',
    icon: Lock,
    tooltip: t('teamLocks.badge.locked', { name: teamName ?? '' }),
    variant: 'outline',
  }
}

function formatBookingDate(slotDate: string): string {
  const d = new Date(slotDate + 'T00:00:00')
  return d.toLocaleDateString(locale.value, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
}

const showTeams = computed(() => {
  const event = authStore.selectedEvent
  if (!event) return false
  return (event.team_count ?? 0) > 0 || authStore.canManageEvent(event.id)
})
/** Team requests this user may decide in the selected event. */
const teamRequestCount = computed(() => authStore.selectedEvent?.pending_team_request_count ?? 0)

/**
 * Not in `navManager`: `isManager` leaves out the people who are only in
 * charge of a task, and they share their tasks on lists too.
 */
const showSharedLists = computed(() => canUseSharedLists(authStore.selectedEvent))

/** Once a task earns vouchers (published or archived) or takes them; until then nothing to show. */
const showVouchers = computed(() => {
  const event = authStore.selectedEvent
  return (event?.voucher_task_count ?? 0) > 0 || (event?.voucher_point_count ?? 0) > 0
})

const navMain = computed(() => {
  const eventItems: NavSubItem[] = sidebarStore.tasks.map((e) => ({
    title: e.name,
    routeName: 'task-detail',
    routeParams: { eventId: e.id },
    badge: e.is_managed
      ? inChargeBadge(e.open_shifts, e.status)
      : e.status && e.status !== 'published'
        ? statusBadge(e.status)
        : e.locked_by_team
          ? lockBadge(e.team_name)
          : eventBadge(e.open_shifts, e.next_shift_date ?? null, e.next_shift_start_time ?? null),
  }))

  const bookingItems: NavSubItem[] = sidebarStore.bookings.map((b) => ({
    // The date stands beside it, and a generated title ends in the shift's
    // times, which cut off the part that tells one booking from another.
    title: shiftHeadline(b.slot_title, '').headline,
    routeName: 'booking-detail',
    routeParams: { bookingId: b.id },
    badge: {
      text: formatBookingDate(b.slot_date),
      variant: 'secondary',
    },
  }))

  return [
    {
      title: 'Tasks',
      titleKey: 'navigation.sidebar.items.tasks.label',
      icon: CalendarDays,
      routeName: 'tasks',
      isActive: listsStartOpen.value,
      items: eventItems,
    },
    {
      title: 'My Bookings',
      titleKey: 'navigation.sidebar.items.myBookings.label',
      icon: BookCheck,
      routeName: 'my-bookings',
      isActive: listsStartOpen.value,
      items: bookingItems,
    },
    ...(showVouchers.value
      ? [
          {
            title: 'Vouchers',
            titleKey: 'navigation.sidebar.items.vouchers.label',
            icon: Ticket,
            routeName: 'my-vouchers',
          },
        ]
      : []),
    {
      title: 'Availability',
      titleKey: 'navigation.sidebar.items.availability.label',
      icon: CalendarCheck,
      routeName: 'availability',
    },
    // Once the event has a team, or for whoever could create the first one.
    ...(showTeams.value
      ? [
          {
            title: 'Teams',
            titleKey: 'teams.nav.label',
            icon: UsersRound,
            routeName: 'teams',
            badge: teamRequestCount.value,
            badgeLabel: t(
              'teams.nav.waiting',
              { count: teamRequestCount.value },
              teamRequestCount.value,
            ),
          },
        ]
      : []),
    ...(showSharedLists.value
      ? [
          {
            title: 'Shared lists',
            titleKey: 'navigation.sidebar.items.sharedLists.label',
            icon: Share2,
            routeName: 'shared-lists',
          },
        ]
      : []),
    // Only once the event has a plan with a picture — an empty map is no help.
    ...((authStore.selectedEvent?.venue_plan_count ?? 0) > 0
      ? [
          {
            title: 'Map',
            titleKey: 'navigation.sidebar.items.venueMap.label',
            icon: MapIcon,
            routeName: 'event-map',
          },
        ]
      : []),
  ]
})

/** Join requests waiting in the selected event; only counted for its admins. */
const joinRequestCount = computed(() => authStore.selectedEvent?.pending_request_count ?? 0)

/**
 * The selected event's settings, for whoever runs it: the entry opens the
 * page and folds out to its tabs, so no detour through "Manage events" or the
 * task list. The links carry no event id and follow the selected event, except
 * while the open settings name one in their address (from the list of events):
 * there they stay with it. Without another event's id a click on People would
 * quietly change the wrong event, and without the selected one's the page would
 * ask about unsaved changes as if you were leaving it. The tabs are the ones
 * `EventSettingsView` shows an event admin.
 */
const openEventId = computed(() => {
  if (route.name !== 'event-settings') return null
  const id = route.params.eventId
  return typeof id === 'string' && id ? id : null
})
const eventSettingsItem = computed<NavItem | null>(() => {
  const event = authStore.selectedEvent
  if (!event || !authStore.canManageEvent(event.id)) return null
  const openId = openEventId.value
  const routeParams = openId ? { eventId: openId } : undefined
  const isOther = !!openId && openId !== event.id
  // The count, and whether there are vouchers, is only known of the selected event.
  const waiting = isOther ? 0 : joinRequestCount.value
  const waitingLabel = t('teams.nav.waiting', { count: waiting }, waiting)
  const tab = (titleKey: string, name?: string, badge?: NavSubItem['badge']): NavSubItem => ({
    title: titleKey,
    titleKey,
    routeName: 'event-settings',
    routeParams,
    // `undefined` is Details, the tab the page opens on without a query.
    routeQuery: { tab: name },
    badge,
  })
  return {
    title: 'Event',
    titleKey: 'navigation.sidebar.items.eventSettings.label',
    icon: CalendarCog,
    routeName: 'event-settings',
    routeParams,
    isActive: route.name === 'event-settings',
    badge: waiting,
    badgeLabel: waitingLabel,
    items: [
      tab('duties.events.detail.nav.details'),
      tab(
        'duties.events.detail.nav.people',
        'people',
        waiting > 0
          ? { text: String(waiting), label: waitingLabel, variant: 'default' }
          : undefined,
      ),
      ...(showVouchers.value && !isOther ? [tab('vouchers.eventSettings.tab', 'vouchers')] : []),
      tab('locations.settings.tab', 'locations'),
      tab('mapEditor.settings.tab', 'map'),
    ],
  }
})

const navManager = computed(() => {
  const items: NavItem[] = []
  if (eventSettingsItem.value) items.push(eventSettingsItem.value)
  if (authStore.isManager) {
    items.push({
      title: 'Reports',
      titleKey: 'admin.reporting.title',
      icon: BarChart3,
      routeName: 'reporting',
    })
  }
  return items
})

/**
 * Pages beyond a single event: "Manage events" for whoever runs one, then the
 * superadmin's platform pages. User management carries the registrations
 * waiting for a decision.
 */
const navAdmin = computed(() => {
  const items: NavItem[] = []
  if (authStore.isManager) {
    items.push({
      title: 'Manage Events',
      titleKey: 'admin.events.title',
      icon: CalendarRange,
      routeName: 'my-events',
    })
  }
  if (authStore.isAdmin) {
    const pending = adminBadge.pending
    items.push(
      {
        title: 'Platform overview',
        titleKey: 'adminPlatform.nav.overview',
        icon: Gauge,
        routeName: 'admin-overview',
      },
      {
        title: 'All events',
        titleKey: 'adminPlatform.nav.events',
        icon: CalendarSearch,
        routeName: 'admin-events',
      },
      {
        title: 'User Management',
        titleKey: 'admin.users.title',
        icon: Users,
        routeName: 'admin-users',
        badge: pending,
        badgeLabel: t('adminPlatform.nav.pending', { count: pending }, pending),
      },
      {
        title: 'Activity & log',
        titleKey: 'adminPlatform.nav.activity',
        icon: ScrollText,
        routeName: 'admin-activity',
      },
    )
  }
  return items
})
</script>

<template>
  <Sidebar
    :side="props.side"
    :variant="props.variant"
    :collapsible="props.collapsible"
    :class="props.class"
  >
    <!-- One landmark around all of it, so a screen reader can jump to the menu. -->
    <nav class="flex min-h-0 flex-1 flex-col" :aria-label="t('navigation.sidebar.label')">
      <SidebarHeader>
        <SidebarBrand :collapsed="state === 'collapsed'" :event="authStore.selectedEvent" />
        <EventSwitcherMenu v-if="showEventSwitcher">
          <template #default="{ open }">
            <button
              type="button"
              data-testid="sidebar-event-switcher"
              class="group flex items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              :class="[
                state === 'collapsed' ? 'justify-center px-0 py-2' : '',
                open ? 'bg-accent' : '',
              ]"
              :aria-label="state === 'collapsed' ? switcherLabel : undefined"
            >
              <!-- The popover owns the button as its trigger, so the hint sits on
                 the icon, which is all the collapsed button shows. -->
              <HintTooltip v-if="state === 'collapsed'" :label="switcherLabel" side="right">
                <span class="flex w-full justify-center">
                  <EventLogo
                    v-if="authStore.selectedEvent"
                    :event="authStore.selectedEvent"
                    size="xs"
                  />
                  <CalendarRange v-else class="size-4 shrink-0 text-muted-foreground" />
                </span>
              </HintTooltip>
              <EventLogo
                v-else-if="authStore.selectedEvent"
                :event="authStore.selectedEvent"
                size="xs"
              />
              <CalendarRange v-else class="size-4 shrink-0 text-muted-foreground" />
              <div v-if="state !== 'collapsed'" class="min-w-0 flex-1">
                <p class="truncate font-medium leading-tight">
                  {{ selectedEventName || t('navigation.sidebar.eventSwitcher.empty') }}
                </p>
                <p class="text-xs text-muted-foreground leading-tight">
                  {{ t('navigation.sidebar.eventSwitcher.hint') }}
                </p>
              </div>
              <ChevronsUpDown
                v-if="state !== 'collapsed'"
                class="size-3.5 shrink-0 text-muted-foreground"
              />
            </button>
          </template>
        </EventSwitcherMenu>
      </SidebarHeader>
      <!--
      One scroller for every group. Not `SidebarContent`: its scroll area is a
      tab stop without a name and draws its bar only under the mouse, so what
      lay below the edge looked as if it did not exist.
    -->
      <div
        ref="menu"
        data-slot="sidebar-content"
        data-sidebar="content"
        class="flex min-h-0 flex-1 scroll-py-8 flex-col gap-2 overflow-x-hidden overflow-y-auto [scrollbar-width:thin] group-data-[collapsible=icon]:scrollbar-none"
      >
        <!-- Home link above the Platform section -->
        <SidebarMenu class="px-2 pt-1">
          <SidebarMenuItem>
            <SidebarMenuButton
              :tooltip="t('navigation.sidebar.items.home.label')"
              :is-active="route.name === 'home'"
              as-child
            >
              <RouterLink :to="{ name: 'home' }" data-testid="sidebar-link-home">
                <House />
                <span>{{ t('navigation.sidebar.items.home.label') }}</span>
                <span
                  v-if="route.name === 'home'"
                  class="ml-auto size-1.5 rounded-full bg-foreground"
                />
              </RouterLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              :tooltip="t('notifications.inboxTitle')"
              :is-active="route.name === 'notifications'"
              as-child
            >
              <RouterLink :to="{ name: 'notifications' }" data-testid="sidebar-link-notifications">
                <Bell />
                <span>{{ t('notifications.inboxTitle') }}</span>
                <span
                  v-if="notificationStore.hasUnread"
                  class="ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-red-700 px-1 text-[10px] font-bold text-white"
                >
                  {{ notificationDisplayCount }}
                </span>
                <span
                  v-else-if="route.name === 'notifications'"
                  class="ml-auto size-1.5 rounded-full bg-foreground"
                />
              </RouterLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <NavMain
          :items="navMain"
          :open="props.open"
          :group-label="selectedEventName"
          class="shrink-0"
        />
        <!-- At the foot of the menu while there is room to spare. -->
        <div class="mt-auto">
          <NavMain
            v-if="navManager.length > 0"
            :items="navManager"
            :open="props.open"
            group-label-key="navigation.sidebar.items.management.label"
            class="shrink-0 px-2 pb-2"
          />
          <NavMain
            v-if="navAdmin.length > 0"
            :items="navAdmin"
            :open="props.open"
            group-label-key="admin.sidebar.section"
            class="shrink-0 px-2 pb-2"
          />
        </div>
        <!-- Fades the menu out at the lower edge while more of it follows; at its
           end this is only empty space under the last entry. -->
        <div
          aria-hidden="true"
          class="pointer-events-none sticky bottom-0 z-10 h-6 shrink-0 bg-linear-to-t from-sidebar to-transparent"
        />
      </div>
      <SidebarFooter class="flex flex-col gap-1 p-2 pb-1">
        <NavUser />
        <RouterLink
          :to="{ name: 'changelog' }"
          data-testid="sidebar-version-link"
          class="inline-flex items-center justify-center gap-1 w-full text-[10px] text-muted-foreground hover:text-foreground transition-colors pb-1 group-data-[collapsible=icon]:hidden"
        >
          <span>WirkSam {{ appVersion }}</span>
          <span v-if="hasNewVersions" class="size-1.5 rounded-full bg-primary" />
        </RouterLink>
      </SidebarFooter>
      <!--
      No native `title` (shadcn ships an English one): the resize cursor is the
      hint here, and a tooltip anchored to a full-height strip would float
      mid-screen over the menu. The header's toggle carries the tooltip.
    -->
      <SidebarRail title="" :aria-label="t('navigation.sidebar.toggle')" />
    </nav>
  </Sidebar>
</template>
