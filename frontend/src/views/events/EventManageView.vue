<script setup lang="ts">
/**
 * Every page of one event's admin area (`/app/manage/:eventId/...`). They share
 * this view, which stays mounted while only the page changes: the event is
 * loaded once, and nothing typed into a form is lost on the way. Another event
 * gets a view of its own (`routerViewKey`), so the id here never changes.
 */
import {
  type Ref,
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  useTemplateRef,
  watch,
} from 'vue'

import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { useAreaStore } from '@/stores/area'
import { useAuthStore } from '@/stores/auth'
import { useNotificationStore } from '@/stores/notification'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'

import Button from '@/components/ui/button/Button.vue'

import EventAppearanceSettings from '@/components/events/EventAppearanceSettings.vue'
import EventEditForm from '@/components/events/EventEditForm.vue'
import EventHelpCallSettings from '@/components/events/EventHelpCallSettings.vue'
import EventHours from '@/components/events/EventHours.vue'
import EventInvitations from '@/components/events/EventInvitations.vue'
import EventJoinRequests from '@/components/events/EventJoinRequests.vue'
import EventManageOverview from '@/components/events/EventManageOverview.vue'
import EventMembers from '@/components/events/EventMembers.vue'
import EventVoucherSettings from '@/components/events/EventVoucherSettings.vue'
import EventVouchers from '@/components/events/EventVouchers.vue'
import EventLocations from '@/components/locations/EventLocations.vue'
import LoadError from '@/components/utils/LoadError.vue'
import VenueMapEditor from '@/components/venue-map/VenueMapEditor.vue'

import type {
  EventInvitationRead,
  EventJoinRequestRead,
  EventMemberRead,
  EventRead,
  TaskListResponse,
  TaskRead,
  VolunteerHours,
} from '@/client/types.gen'
import { type NormalizedApiError, normalizeApiError } from '@/lib/api-errors'
import { type ManageSection, staysInEventArea } from '@/lib/areas'
import { focusIsLost } from '@/lib/focus'
import { focusHeading } from '@/lib/utils'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const areaStore = useAreaStore()
const notificationStore = useNotificationStore()
const { get } = useAuthenticatedClient()

const eventId = route.params.eventId as string

const section = ref<ManageSection>(route.meta.section ?? 'overview')
watch(
  () => route.meta.section,
  (next) => {
    // The route also changes on the way out, to a page without a section.
    if (next) section.value = next
  },
)

const event = ref<EventRead | null>(null)
const tasks = ref<TaskRead[]>([])
const members = ref<EventMemberRead[]>([])
const invitations = ref<EventInvitationRead[]>([])
const joinRequests = ref<EventJoinRequestRead[]>([])
const hours = ref<VolunteerHours[]>([])
type ListName = 'members' | 'invitations' | 'join-requests' | 'hours'
/** Lists that did not load. Nobody may read "none" where it only means that. */
const failed = reactive(new Set<ListName>())
const requestsFailed = computed(() => failed.has('join-requests'))
const loading = ref(true)
const loadError = ref<NormalizedApiError | null>(null)
/** No such event, as far as this person may know; 422 is an address that is no id at all. */
const missing = computed(() => [404, 422].includes(loadError.value?.status ?? 0))

/**
 * Once a task earns vouchers (published or archived) or takes them, the event
 * has voucher rules and people with vouchers. A draft counts here too, although
 * not in the event's counts, so the rules can be set before the task goes out
 * (its people in charge are already bound by them).
 */
const usesVouchers = computed(
  () =>
    (event.value?.voucher_task_count ?? 0) > 0 ||
    (event.value?.voucher_point_count ?? 0) > 0 ||
    tasks.value.some((task) => (task.vouchers_per_shift ?? 0) > 0 || task.is_voucher_point),
)

/** Pages with something to fill in: once opened they stay, only hidden. */
const opened = reactive(new Set<ManageSection>())
watch(section, (current) => opened.add(current), { immediate: true })

/** The page is on its way out; an answer that comes now must not move anybody. */
let left = false

const heading = useTemplateRef<HTMLElement>('heading')
/**
 * For when the control that was used goes with what it changed. After a frame:
 * the browser lets go of it only then.
 */
async function keepFocus() {
  await nextTick()
  await new Promise((resolve) => requestAnimationFrame(resolve))
  if (!left && focusIsLost()) focusHeading(heading.value)
}
// A link on the page itself (the overview's rows) goes with its page.
watch(section, keepFocus)

/** "Try again" goes with the error it stands in. */
async function retry(load: () => Promise<unknown>) {
  await load()
  await keepFocus()
}

// One question for all of them, however many hold something unsaved.
const editForm = useTemplateRef<InstanceType<typeof EventEditForm>>('editForm')
const helpCalls = useTemplateRef<InstanceType<typeof EventHelpCallSettings>>('helpCalls')
const voucherRules = useTemplateRef<InstanceType<typeof EventVoucherSettings>>('voucherRules')
useUnsavedChanges(
  () => !!(editForm.value?.dirty || helpCalls.value?.dirty || voucherRules.value?.dirty),
  { keeps: staysInEventArea },
)

// The menus around the page name the event and count its requests from here.
// Only once all of it is there: a count published too early would drop to 0.
watch([loading, event, () => joinRequests.value.length, requestsFailed, usesVouchers], () => {
  if (loading.value || !event.value) return
  areaStore.publish({
    eventId,
    event: event.value,
    // Without the list, the number the event came with is the best there is.
    waiting: requestsFailed.value
      ? (event.value.pending_request_count ?? 0)
      : joinRequests.value.length,
    usesVouchers: usesVouchers.value,
  })
})
onBeforeUnmount(() => {
  left = true
  areaStore.unpublish(eventId)
})

/** The last request for each list: an older answer that comes late is dropped. */
const latest: Partial<Record<ListName, number>> = {}

async function loadList<T>(
  target: Ref<T[]>,
  name: ListName,
  query?: Record<string, string>,
  /** Nobody asked for it: what is there stays when it does not load. */
  unasked = false,
) {
  const request = (latest[name] ?? 0) + 1
  latest[name] = request
  try {
    const { data } = await get<{ data: T[] }>({ url: `/events/${eventId}/${name}`, query })
    if (request !== latest[name]) return
    target.value = data
    failed.delete(name)
  } catch {
    if (request !== latest[name] || unasked) return
    target.value = []
    failed.add(name)
  }
}

async function loadMembers() {
  await loadList(members, 'members')
  // The overview's number follows a request that was just accepted.
  if (event.value && members.value.length > 0) event.value.member_count = members.value.length
}

function loadInvitations() {
  return loadList(invitations, 'invitations')
}

function loadJoinRequests(unasked = false) {
  return loadList(joinRequests, 'join-requests', { status: 'pending' }, unasked)
}

/**
 * Somebody may have asked to join, or to join a team, since the page was
 * loaded. Only what the menu and the overview count is read again: the forms
 * keep the event they work on.
 */
async function refreshWaiting() {
  if (loading.value || !event.value) return
  const counts = get<{ data: EventRead }>({ url: `/events/${eventId}` }).catch(() => null)
  await loadJoinRequests(true)
  const fresh = (await counts)?.data
  if (fresh && event.value) {
    event.value.pending_request_count = fresh.pending_request_count
    event.value.pending_team_request_count = fresh.pending_team_request_count
  }
}
// The stream only sends how many notifications there are, as for the bell.
watch(
  () => notificationStore.unreadCount,
  (now, before) => {
    if (now > before) void refreshWaiting()
  },
)
watch(section, (current) => {
  if (current === 'people' && event.value) void loadJoinRequests(true)
})

function loadHours() {
  return loadList(hours, 'hours')
}

/** Total minutes per member, for the badge on each roster row. */
const hoursByUser = computed(() =>
  Object.fromEntries(hours.value.map((h) => [h.user_id, h.total_minutes])),
)

async function loadPeople() {
  await Promise.all([loadMembers(), loadInvitations(), loadJoinRequests(), loadHours()])
}

/** A request was decided: the everyday menu's count of them goes down with it. */
async function handleJoinRequestsUpdated() {
  await loadPeople()
  void authStore.refreshSelectedEvent(eventId)
}

/** After leaving an event the user no longer belongs here — send them home. */
async function handleLeft() {
  await authStore.loadProfile()
  router.push({ name: 'select-event', query: { mode: 'switch' } })
}

function fetchTasks() {
  return get<{ data: TaskListResponse }>({
    url: '/tasks/',
    query: { limit: 200, event_id: eventId, all_events: true },
  })
}

/** Everything moved to other days: the tasks' dates mark the calendars. */
async function loadTasks() {
  try {
    tasks.value = (await fetchTasks()).data.items
  } catch {
    // The marks in the calendar stay on the old days until the next load.
  }
}

/**
 * Somebody who stopped running the event while signed in still has the old role
 * in the store, which is what let them in. Asks for it again, and only once the
 * store says the same as the server moves on to the members' page: with the old
 * role the guard there would send them straight back.
 */
async function forwardedAsMember(loaded: EventRead): Promise<boolean> {
  if (loaded.can_manage || !authStore.canManageEvent(eventId)) return false
  await authStore.loadProfile().catch(() => null)
  if (left) return true
  if (authStore.canManageEvent(eventId)) return false
  await router.replace({
    name: 'event-settings',
    params: { eventId },
    query: section.value === 'people' ? { tab: 'people' } : {},
  })
  return true
}

async function loadEvent() {
  loading.value = true
  loadError.value = null
  areaStore.unpublish(eventId)
  try {
    const [eventRes, tasksRes] = await Promise.all([
      get<{ data: EventRead }>({ url: `/events/${eventId}` }),
      fetchTasks(),
    ])
    if (await forwardedAsMember(eventRes.data)) return
    event.value = eventRes.data
    tasks.value = tasksRes.data.items
    await loadPeople()
  } catch (error) {
    loadError.value = normalizeApiError(error)
    if (!left) areaStore.report(eventId, missing.value ? 'missing' : 'failed')
  } finally {
    loading.value = false
  }
}

/**
 * Into the same object: a new one makes the edit form take over its dates
 * again, and dates picked but not saved would be gone with every new colour.
 */
function handleUpdated(updated: EventRead) {
  if (event.value) Object.assign(event.value, updated)
}

/** Name, dates or status changed: the menu shows them too. */
function handleSaved(updated: EventRead) {
  handleUpdated(updated)
  void authStore.refreshSelectedEvent(eventId)
}

onMounted(loadEvent)
</script>

<template>
  <!-- One width for every page, so the heading stays put. The map editor uses
       all of it; the other pages keep the narrower column. -->
  <div class="mx-auto max-w-6xl space-y-6">
    <h1 ref="heading" data-testid="page-heading" class="text-2xl font-bold sm:text-3xl">
      {{ t(`areas.event.nav.${section}`) }}
    </h1>

    <div v-if="loading" class="py-12 text-center text-muted-foreground">
      {{ t('common.states.loading') }}
    </div>

    <div
      v-else-if="missing"
      class="space-y-4 py-12 text-center"
      data-testid="event-settings-missing"
    >
      <div class="space-y-1">
        <h2 class="text-lg font-semibold">{{ t('duties.events.detail.notFound.title') }}</h2>
        <p class="text-sm text-muted-foreground">{{ t('duties.events.detail.notFound.hint') }}</p>
      </div>
      <Button as-child variant="outline">
        <!-- A superadmin gets here with any address; the platform lists every event. -->
        <RouterLink v-if="authStore.isAdmin" :to="{ name: 'admin-events' }">
          {{ t('adminPlatform.nav.events') }}
        </RouterLink>
        <RouterLink v-else :to="{ name: 'my-events' }">
          {{ t('admin.events.title') }}
        </RouterLink>
      </Button>
    </div>

    <LoadError v-else-if="loadError" :message="loadError.message" @retry="retry(loadEvent)" />

    <template v-else-if="event">
      <!-- These two start with a line about the page, which belongs to the heading. -->
      <div v-if="section === 'overview'" class="-mt-4 max-w-4xl" data-testid="manage-section-overview">
        <EventManageOverview
          :event="event"
          :tasks="tasks"
          :invitations="invitations"
          :join-requests="joinRequests"
          :requests-failed="requestsFailed"
          :uses-vouchers="usesVouchers"
          :selected-event="authStore.selectedEvent"
          :is-member="eventId in authStore.eventRoles"
          @retry-requests="retry(loadJoinRequests)"
        />
      </div>

      <div
        v-if="opened.has('people')"
        v-show="section === 'people'"
        class="max-w-4xl space-y-6"
        data-testid="manage-section-people"
      >
        <LoadError
          v-if="requestsFailed"
          :message="t('areas.event.overview.requestsFailed')"
          data-testid="join-requests-failed"
          @retry="retry(loadJoinRequests)"
        />
        <EventJoinRequests
          v-else
          :event-id="eventId"
          :requests="joinRequests"
          @updated="handleJoinRequestsUpdated"
        />
        <LoadError
          v-if="failed.has('invitations')"
          :message="t('areas.event.loadFailed.invitations')"
          data-testid="invitations-failed"
          @retry="retry(loadInvitations)"
        />
        <EventInvitations
          v-show="!failed.has('invitations')"
          :event-id="eventId"
          :invitations="invitations"
          @updated="loadInvitations"
        />
        <LoadError
          v-if="failed.has('members')"
          :message="t('areas.event.loadFailed.members')"
          data-testid="members-failed"
          @retry="retry(loadMembers)"
        />
        <EventMembers
          v-else
          :event-id="eventId"
          :members="members"
          can-edit
          :is-owner="authStore.isEventOwner(eventId)"
          :hours-by-user="hoursByUser"
          @updated="loadPeople"
          @left="handleLeft"
        />
      </div>

      <div
        v-if="opened.has('details')"
        v-show="section === 'details'"
        class="max-w-4xl space-y-6"
        data-testid="manage-section-details"
      >
        <EventEditForm
          ref="editForm"
          :event="event"
          :event-id="eventId"
          :tasks="tasks"
          @updated="handleSaved"
          @moved="loadTasks"
        />
        <EventAppearanceSettings :event="event" @updated="handleUpdated" />
        <EventHelpCallSettings ref="helpCalls" :event="event" @updated="handleUpdated" />
      </div>

      <div v-if="section === 'hours'" class="max-w-4xl" data-testid="manage-section-hours">
        <LoadError
          v-if="failed.has('hours')"
          :message="t('areas.event.loadFailed.hours')"
          data-testid="hours-failed"
          @retry="retry(loadHours)"
        />
        <EventHours
          v-else
          :event-id="eventId"
          :hours="hours"
          :members="members"
          @updated="loadHours"
        />
      </div>

      <div
        v-if="opened.has('vouchers')"
        v-show="section === 'vouchers'"
        class="max-w-4xl space-y-6"
        data-testid="manage-section-vouchers"
      >
        <template v-if="usesVouchers">
          <EventVoucherSettings
            ref="voucherRules"
            :event="event"
            :tasks="tasks"
            @updated="handleUpdated"
          />
          <EventVouchers v-if="section === 'vouchers'" :event-id="eventId" :members="members" />
        </template>
        <div
          v-else
          class="rounded-xl border border-dashed px-4 py-8 text-center"
          data-testid="vouchers-unused"
        >
          <h2 class="text-lg font-semibold">{{ t('areas.event.vouchersUnused.title') }}</h2>
          <p class="mx-auto mt-1 max-w-prose text-sm text-muted-foreground">
            {{ t('areas.event.vouchersUnused.text') }}
          </p>
        </div>
      </div>

      <div v-if="section === 'locations'" class="max-w-4xl" data-testid="manage-section-locations">
        <EventLocations :event-id="eventId" />
      </div>

      <div v-if="section === 'map'" class="-mt-4" data-testid="manage-section-map">
        <VenueMapEditor :event-id="eventId" :sandbox="!!event.is_sandbox" />
      </div>
    </template>
  </div>
</template>
