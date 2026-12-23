<script setup lang="ts">
/**
 * The dashboard.
 *
 * It used to be a month calendar with three date-range layers painted on it,
 * which looked like an overview and answered nothing: whether you are due
 * anywhere, and where people are still missing, both needed you to open the
 * grid and count. So the page became two lists and a headline — what you have
 * said yes to, and what still needs somebody — with the calendar left where it
 * belongs, on the Tasks screen, behind a view switch.
 *
 * The layout now leads with the next shift as a big green card: when, where,
 * how long until it starts, and on desktop a bar of the day. Beside it sits
 * what you have (your vouchers, and on a phone the hours you signed up for).
 * Below that comes what needs the organiser, then your whole plan day by day,
 * then the shifts still short of people as cards you can sign up from. Phones
 * read it top to bottom; on desktop the same DOM is laid out by grid, so
 * every test id exists exactly once at every width. The old "Anything else"
 * buttons went, because they repeated the navigation.
 *
 * "Desktop" here means the page has room, not that the screen is wide: the
 * page is a container and the three-column layout switches on at 56rem of
 * page (`@4xl:`), not at the `lg` screen width. At 1024 px the sidebar takes
 * a quarter of the screen, and three columns in what is left wrapped the
 * start time onto two lines and squeezed the to-do list to a word per line.
 * The components below use the same `@4xl:` variant, so their desktop look
 * follows the same switch. That variant answers to the nearest container, so
 * nothing inside the page may become a container of its own.
 *
 * The page keeps its own clock, ticking once a minute, which the countdown,
 * the greeting and every "today" label read, so they stay true while the tab
 * is left open, and a shift that ends while you look moves the card on. The
 * voucher balance is re-read the same way: the server works out what a shift
 * earned when the account is read, so after a voucher shift ends the card
 * would otherwise keep saying "0 available" and keep "Show my code" disabled.
 */
import { computed, onMounted, ref, watch } from 'vue'

import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useMyVoucherAccount } from '@/composables/useMyVoucherAccount'

import AttentionList from '@/components/dashboard/AttentionList.vue'
import CommittedTile from '@/components/dashboard/CommittedTile.vue'
import DashboardHeader from '@/components/dashboard/DashboardHeader.vue'
import DashboardSkeleton from '@/components/dashboard/DashboardSkeleton.vue'
import DashboardVoucherCard from '@/components/dashboard/DashboardVoucherCard.vue'
import EmptyPlanCard from '@/components/dashboard/EmptyPlanCard.vue'
import MyPlan from '@/components/dashboard/MyPlan.vue'
import NextShiftHero from '@/components/dashboard/NextShiftHero.vue'
import OnSiteToggle from '@/components/dashboard/OnSiteToggle.vue'
import OpenShiftsSection from '@/components/dashboard/OpenShiftsSection.vue'
import RequestsForYou from '@/components/dashboard/RequestsForYou.vue'
import ShiftDetailDialog from '@/components/tasks/ShiftDetailDialog.vue'
import VoucherCodeDialog from '@/components/vouchers/VoucherCodeDialog.vue'

import type { DashboardFeedResponse, DashboardShift, TaskListResponse } from '@/client'
import { toastApiError } from '@/lib/api-errors'
import {
  attentionItems,
  endedShiftsKey,
  eventDay,
  greetingName,
  nextUnfinished,
  voucherShiftsDueKey,
} from '@/lib/dashboard'
import { scrollToSection } from '@/lib/scroll-to-section'

const authStore = useAuthStore()
const { get } = useAuthenticatedClient()
const vouchers = useMyVoucherAccount()

const feed = ref<DashboardFeedResponse | null>(null)
/** The event has no published task: an empty plan, not a full one. */
const noPlan = ref(false)
const loading = ref(true)
/** Bumped per request, so an answer for an event no longer selected is dropped. */
let feedRequest = 0

// The clock the countdown, greeting and "today" labels read. Refreshed every
// minute and whenever the tab comes back.
const now = ref(new Date())
useIntervalFn(() => {
  now.value = new Date()
}, 60_000)
watch(useDocumentVisibility(), (visibility) => {
  if (visibility === 'visible') now.value = new Date()
})

const detailShiftId = ref<string | null>(null)
/** The dialog's title. The shift's own one often repeats its times. */
const detailTaskName = ref<string | null>(null)
const showShiftDetail = ref(false)
const codeOpen = ref(false)

const myShifts = computed<DashboardShift[]>(() => feed.value?.my_shifts ?? [])
/**
 * The first of your shifts that is not over by the page's clock. The feed
 * sends a shift until it ends by the server's clock, so a shift under way
 * stays on the card ("happening now"); when one ends while you look, the feed
 * is re-read (below) and, should the server still send it, it is skipped here.
 */
const nextShift = computed<DashboardShift | null>(() => nextUnfinished(myShifts.value, now.value))
const hasShift = computed(() => nextShift.value !== null)
const hasPlan = computed(() => myShifts.value.length > 0)
const attention = computed(() => attentionItems(feed.value?.attention))
const showVouchers = computed(() => vouchers.visible.value && !!vouchers.account.value)
/** Wait for the voucher account too, so its card does not pop in after the rest. */
const ready = computed(() => !loading.value && vouchers.settled.value)

const greetName = computed(() => greetingName(authStore.profile))
const dayOfEvent = computed(() => eventDay(authStore.selectedEvent, now.value))
const venueMapEventId = computed(() => {
  const event = authStore.selectedEvent
  return event && (event.venue_plan_count ?? 0) > 0 ? event.id : null
})
const showHeaderFindShift = computed(() => !authStore.selectedEvent?.is_expired && !noPlan.value)

/** Changes when another of your shifts ends, so the feed is re-read then. */
const endedShifts = computed(() => endedShiftsKey(myShifts.value, now.value))
/** Voucher shifts that have ended since the account was read. */
const voucherShiftsDue = computed(() =>
  voucherShiftsDueKey(vouchers.account.value?.shifts ?? [], now.value),
)

/**
 * Whether nothing is open because nothing is planned. The feed counts only
 * open shifts, so with none it takes a second look; a page with shifts on it
 * never pays for that. Unsure (the request failed) counts as planned.
 */
async function hasNoPlan(data: DashboardFeedResponse): Promise<boolean> {
  if (!data.event_id || data.open_shift_count > 0) return false
  try {
    const res = await get<{ data: TaskListResponse }>({
      url: '/tasks/',
      query: { event_id: data.event_id, status: 'published', limit: 1 },
    })
    return res.data.total === 0
  } catch {
    return false
  }
}

async function loadFeed({ silent = false }: { silent?: boolean } = {}) {
  const id = ++feedRequest
  if (!silent) {
    loading.value = true
    // A new event's feed is on its way (the skeleton covers the gap). Should
    // it fail, the page must not go on showing the old event's open shifts
    // and to-do list under the new event's name.
    feed.value = null
    noPlan.value = false
  }
  try {
    const res = await get<{ data: DashboardFeedResponse }>({ url: '/dashboard/feed' })
    if (id !== feedRequest) return
    const empty = await hasNoPlan(res.data)
    if (id !== feedRequest) return
    feed.value = res.data
    noPlan.value = empty
    // The feed counts team requests across every event; the Teams badge
    // shows the selected event's share. Re-read that whenever either side
    // has any, so the badge follows the dashboard (none anywhere: nothing
    // can be stale).
    const selected = authStore.selectedEvent
    if (
      selected &&
      ((res.data.pending_team_request_count ?? 0) > 0 ||
        (selected.pending_team_request_count ?? 0) > 0)
    ) {
      void authStore.refreshSelectedEvent(selected.id)
    }
  } catch (error) {
    if (id === feedRequest) toastApiError(error)
  } finally {
    if (id === feedRequest) loading.value = false
  }
}

const openShiftDetail = (shiftId: string) => {
  const shifts = [...myShifts.value, ...(feed.value?.open_shifts ?? [])]
  detailTaskName.value = shifts.find((s) => s.shift_id === shiftId)?.task_name ?? null
  detailShiftId.value = shiftId
  showShiftDetail.value = true
}

/** A booking or a team changed: the lists and the voucher balance may have too. */
function onBookingChanged() {
  void loadFeed({ silent: true })
  void vouchers.reload()
}

/**
 * The phone's "See my plan" button. A scroll rather than a `#dashboard-plan`
 * link, because the router-view key is the full path and a hash navigation
 * would remount the page. Focus follows, so a keyboard or screen reader user
 * lands where the screen went.
 */
function goToPlan() {
  if (scrollToSection('dashboard-plan')) {
    document.getElementById('dashboard-plan-title')?.focus({ preventScroll: true })
  }
}

onMounted(() => void loadFeed())

// Switching event from the header used to leave the old event's open shifts on
// screen until the next visit. No event at all is somebody leaving (signing out,
// ending the demo): the page goes in a moment, and a request without a session
// would send them off with an error.
watch(
  () => authStore.selectedEventId,
  (next) => {
    if (next) void loadFeed()
  },
)

watch(endedShifts, (ended) => {
  if (ended) void loadFeed({ silent: true })
})

/**
 * Re-read the voucher account once a voucher shift has ended by the page's
 * clock. The server decides on its own clock, so if ours runs a little ahead
 * the first answer can still say "to come"; a couple more tries on the next
 * ticks cover that without polling forever.
 */
let voucherRetry = { key: '', tries: 0 }
watch([voucherShiftsDue, now], ([due]) => {
  if (!due) return
  if (due !== voucherRetry.key) voucherRetry = { key: due, tries: 0 }
  if (voucherRetry.tries >= 3) return
  voucherRetry.tries += 1
  void vouchers.reload()
})
</script>

<template>
  <div
    class="@container mx-auto max-w-6xl space-y-5 pt-4 pb-7 lg:space-y-6 lg:px-6 lg:pt-6 lg:pb-12"
  >
    <DashboardHeader
      :now="now"
      :name="greetName"
      :event-day="dayOfEvent"
      :show-find-shift="showHeaderFindShift"
      :event="authStore.selectedEvent"
    />

    <DashboardSkeleton v-if="!ready" />

    <template v-else>
      <!-- Help calls and shift requests waiting for an answer -->
      <RequestsForYou @changed="onBookingChanged" />
      <!-- "I'm on site and have time", while the event runs -->
      <OnSiteToggle :event="authStore.selectedEvent" :now="now" />

      <!-- Row 1: the next shift, and beside it what you have -->
      <div
        v-if="hasShift || showVouchers || !noPlan"
        class="grid grid-cols-2 gap-x-3 gap-y-5 @4xl:grid-cols-3 @4xl:gap-6"
      >
        <NextShiftHero
          v-if="hasShift || !noPlan"
          class="col-span-2"
          :class="showVouchers ? '@4xl:col-span-2' : '@4xl:col-span-3'"
          :shift="nextShift"
          :now="now"
          :open-places="feed?.open_places ?? 0"
          :venue-map-event-id="venueMapEventId"
          :current-event-id="feed?.event_id ?? null"
          :alone="!showVouchers"
          @open="openShiftDetail($event.shift_id)"
        />
        <DashboardVoucherCard
          v-if="showVouchers && vouchers.account.value && vouchers.eventId.value"
          :class="hasShift ? 'col-span-1' : 'col-span-2 @4xl:col-span-1'"
          :account="vouchers.account.value"
          :event-id="vouchers.eventId.value"
          :expired="vouchers.isExpired.value"
          :can-show-code="vouchers.canShowCode.value"
          @show-code="codeOpen = true"
        />
        <CommittedTile
          v-if="hasShift"
          :class="showVouchers ? 'col-span-1' : 'col-span-2'"
          :minutes="feed?.my_minutes ?? 0"
          :shift-count="feed?.my_shift_count ?? 0"
          @to-plan="goToPlan"
        />
      </div>

      <EmptyPlanCard
        v-if="noPlan && feed?.event_id"
        :event-id="feed.event_id"
        :can-manage="authStore.canManageEvent(feed.event_id)"
        :draft-count="feed.attention?.draft_tasks ?? 0"
      />

      <!-- Row 2: what needs the organiser, and your plan -->
      <div
        v-if="attention.length > 0 || hasPlan"
        class="grid gap-5 @4xl:grid-cols-3 @4xl:items-start @4xl:gap-6"
      >
        <AttentionList
          v-if="attention.length > 0"
          :items="attention"
          :event-id="feed?.event_id ?? null"
          :class="hasPlan ? '@4xl:col-start-3 @4xl:row-start-1' : '@4xl:col-span-3'"
        />
        <MyPlan
          v-if="hasPlan"
          :shifts="myShifts"
          :next-booking-id="nextShift?.booking_id ?? null"
          :total-count="feed?.my_shift_count ?? 0"
          :minutes="feed?.my_minutes ?? 0"
          :current-event-id="feed?.event_id ?? null"
          :now="now"
          :class="
            attention.length > 0
              ? '@4xl:col-span-2 @4xl:col-start-1 @4xl:row-start-1'
              : '@4xl:col-span-3'
          "
          @select="openShiftDetail"
        />
      </div>

      <OpenShiftsSection
        v-if="!noPlan"
        :shifts="feed?.open_shifts ?? []"
        :total-count="feed?.open_shift_count ?? 0"
        :open-places="feed?.open_places ?? 0"
        :now="now"
        :show-event-name="!feed?.event_id"
        @select="openShiftDetail"
      />
    </template>

    <ShiftDetailDialog
      v-model:open="showShiftDetail"
      :shift-id="detailShiftId"
      :task-name="detailTaskName"
      @booking-updated="onBookingChanged"
      @team-joined="onBookingChanged"
    />
    <VoucherCodeDialog
      v-if="vouchers.eventId.value"
      v-model:open="codeOpen"
      :event-id="vouchers.eventId.value"
      @redeemed="vouchers.reload"
    />
  </div>
</template>
