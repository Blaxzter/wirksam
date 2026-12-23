<script setup lang="ts">
import {
  type Component,
  type Ref,
  computed,
  nextTick,
  onMounted,
  reactive,
  ref,
  useTemplateRef,
  watch,
} from 'vue'

import { Info, Map as MapIcon, MapPin, Pencil, Ticket, Users } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'

import Button from '@/components/ui/button/Button.vue'

import EventAppearanceSettings from '@/components/events/EventAppearanceSettings.vue'
import EventDetailsSummary from '@/components/events/EventDetailsSummary.vue'
import EventEditForm from '@/components/events/EventEditForm.vue'
import EventHelpCallSettings from '@/components/events/EventHelpCallSettings.vue'
import EventHours from '@/components/events/EventHours.vue'
import EventInvitations from '@/components/events/EventInvitations.vue'
import EventJoinRequests from '@/components/events/EventJoinRequests.vue'
import EventLogo from '@/components/events/EventLogo.vue'
import EventMembers from '@/components/events/EventMembers.vue'
import EventVoucherSettings from '@/components/events/EventVoucherSettings.vue'
import EventVouchers from '@/components/events/EventVouchers.vue'
import StickyPageBar from '@/components/layout/StickyPageBar.vue'
import EventLocations from '@/components/locations/EventLocations.vue'
import LoadError from '@/components/utils/LoadError.vue'
import ScrollRow from '@/components/utils/ScrollRow.vue'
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

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const { get } = useAuthenticatedClient()

const targetEventId = computed<string | null>(() => {
  const p = route.params.eventId
  if (typeof p === 'string' && p) return p
  return authStore.selectedEventId ?? null
})

type Tab = 'details' | 'people' | 'vouchers' | 'locations' | 'map'
const activeTab = ref<Tab>('details')

function readTabFromQuery() {
  // The route also changes on the way out; another page's `?tab=` is not ours.
  if (route.name !== 'event-settings') return
  const qTab = route.query.tab
  // Teams moved to a page of their own; old `?tab=teams` links land there.
  if (qTab === 'teams') {
    router.replace({
      name: 'teams',
      params: { eventId: targetEventId.value ?? undefined },
      query: typeof route.query.team === 'string' ? { team: route.query.team } : {},
    })
    return
  }
  // "managers" is the old name for this tab; keep old links working.
  if (qTab === 'people' || qTab === 'managers') activeTab.value = 'people'
  else if (qTab === 'vouchers' || qTab === 'locations' || qTab === 'map') activeTab.value = qTab
  else activeTab.value = 'details'
}
readTabFromQuery()
watch(() => route.query.tab, readTabFromQuery)

function setTab(tab: Tab) {
  activeTab.value = tab
  router.replace({
    query: {
      ...route.query,
      tab: tab === 'details' ? undefined : tab,
    },
  })
}

const event = ref<EventRead | null>(null)
const tasks = ref<TaskRead[]>([])
const members = ref<EventMemberRead[]>([])
const invitations = ref<EventInvitationRead[]>([])
const joinRequests = ref<EventJoinRequestRead[]>([])
const hours = ref<VolunteerHours[]>([])
const loading = ref(false)
const loadError = ref<NormalizedApiError | null>(null)
/** No such event, as far as this person may know; 422 is an address that is no id at all. */
const missing = computed(
  () => !targetEventId.value || [404, 422].includes(loadError.value?.status ?? 0),
)

const canManage = computed(() =>
  targetEventId.value ? authStore.canManageEvent(targetEventId.value) : false,
)
const isOwner = computed(() =>
  targetEventId.value ? authStore.isEventOwner(targetEventId.value) : false,
)
/** Anyone in the event can see the roster; only admins get the rest. */
const isMember = computed(() =>
  targetEventId.value ? authStore.isEventMember(targetEventId.value) : false,
)

/**
 * Once a task earns vouchers (published or archived) or takes them, the
 * organisers get the Vouchers tab: its rules and who has how many. A draft
 * counts here too, although not in the event's counts, so the rules can be
 * set before the task goes out (its people in charge are already bound by
 * them).
 */
const usesVouchers = computed(
  () =>
    (event.value?.voucher_task_count ?? 0) > 0 ||
    (event.value?.voucher_point_count ?? 0) > 0 ||
    tasks.value.some((task) => (task.vouchers_per_shift ?? 0) > 0 || task.is_voucher_point),
)

/**
 * The tab actually shown: "vouchers", "locations" and "map" are for event
 * admins (vouchers only once the event uses them), so a shared `?tab=map` link
 * falls back to the details for everyone else.
 */
const shownTab = computed<Tab>(() => {
  if ((activeTab.value === 'locations' || activeTab.value === 'map') && !canManage.value)
    return 'details'
  if (activeTab.value === 'vouchers' && !(canManage.value && usesVouchers.value)) return 'details'
  return activeTab.value
})

const tabs = computed(() => {
  const list: { key: Tab; label: string; icon: Component }[] = [
    {
      key: 'details',
      label: t('duties.events.detail.nav.details'),
      icon: canManage.value ? Pencil : Info,
    },
  ]
  if (isMember.value)
    list.push({ key: 'people', label: t('duties.events.detail.nav.people'), icon: Users })
  if (!canManage.value) return list
  if (usesVouchers.value)
    list.push({ key: 'vouchers', label: t('vouchers.eventSettings.tab'), icon: Ticket })
  list.push(
    { key: 'locations', label: t('locations.settings.tab'), icon: MapPin },
    { key: 'map', label: t('mapEditor.settings.tab'), icon: MapIcon },
  )
  return list
})

/** Tabs shown since the event was opened. */
const opened = reactive(new Set<Tab>())

// On a phone the tab row scrolls sideways: keep the chosen tab in view, so a
// `?tab=map` link does not open with its tab cut off at the edge. Again when a
// tab or the count beside "People" arrives and pushes the others along.
const tabRow = useTemplateRef<InstanceType<typeof ScrollRow>>('tabRow')
watch(
  [shownTab, () => tabs.value.length, () => joinRequests.value.length > 0],
  async ([tab]) => {
    opened.add(tab)
    await nextTick()
    tabRow.value?.scroller
      ?.querySelector<HTMLElement>(`[data-testid="tab-${tab}"]`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  },
  { immediate: true },
)

// One question for all of them, however many hold something unsaved.
const editForm = useTemplateRef<InstanceType<typeof EventEditForm>>('editForm')
const helpCalls = useTemplateRef<InstanceType<typeof EventHelpCallSettings>>('helpCalls')
const voucherRules = useTemplateRef<InstanceType<typeof EventVoucherSettings>>('voucherRules')
useUnsavedChanges(
  () => !!(editForm.value?.dirty || helpCalls.value?.dirty || voucherRules.value?.dirty),
)

/**
 * Read one list of the event into `target`. The page outlives a switch to
 * another event (tabs no longer remount it), so an answer that arrives after
 * the switch is dropped rather than shown under the new event's name.
 */
async function loadList<T>(
  target: Ref<T[]>,
  url: string,
  query?: Record<string, string>,
): Promise<void> {
  const id = targetEventId.value
  if (!id) return
  let data: T[] = []
  try {
    data = (await get<{ data: T[] }>({ url: `/events/${id}/${url}`, query })).data
  } catch {
    // An empty list, as before: the section shows its empty state.
  }
  if (id === targetEventId.value) target.value = data
}

function loadMembers() {
  return loadList(members, 'members')
}

function loadInvitations() {
  return canManage.value ? loadList(invitations, 'invitations') : Promise.resolve()
}

function loadJoinRequests() {
  return canManage.value
    ? loadList(joinRequests, 'join-requests', { status: 'pending' })
    : Promise.resolve()
}

function loadHours() {
  return canManage.value ? loadList(hours, 'hours') : Promise.resolve()
}

/** Total minutes per member, for the badge on each roster row. */
const hoursByUser = computed(() =>
  canManage.value
    ? Object.fromEntries(hours.value.map((h) => [h.user_id, h.total_minutes]))
    : undefined,
)

async function loadPeople() {
  await Promise.all([loadMembers(), loadInvitations(), loadJoinRequests(), loadHours()])
}

/** A request was decided: the sidebar's count of waiting requests goes down with it. */
async function handleJoinRequestsUpdated() {
  await loadPeople()
  if (targetEventId.value) void authStore.refreshSelectedEvent(targetEventId.value)
}

/** After leaving an event the user no longer belongs here — send them home. */
async function handleLeft() {
  await authStore.loadProfile()
  router.push({ name: 'select-event', query: { mode: 'switch' } })
}

function fetchTasks(id: string) {
  return get<{ data: TaskListResponse }>({
    url: '/tasks/',
    query: { limit: 200, event_id: id, all_events: true },
  })
}

/** Everything moved to other days: the tasks' dates mark the calendars. */
async function loadTasks() {
  const id = targetEventId.value
  if (!id) return
  try {
    const res = await fetchTasks(id)
    if (id === targetEventId.value) tasks.value = res.data.items
  } catch {
    // The marks in the calendar stay on the old days until the next load.
  }
}

async function loadEvent() {
  const id = targetEventId.value
  if (!id) return
  loading.value = true
  loadError.value = null
  try {
    const [eventRes, tasksRes] = await Promise.all([
      get<{ data: EventRead }>({ url: `/events/${id}` }),
      fetchTasks(id),
    ])
    if (id !== targetEventId.value) return
    event.value = eventRes.data
    tasks.value = tasksRes.data.items
    if (isMember.value) await loadPeople()
  } catch (error) {
    if (id === targetEventId.value) loadError.value = normalizeApiError(error)
  } finally {
    if (id === targetEventId.value) loading.value = false
  }
}

function handleUpdated(updated: EventRead) {
  event.value = updated
}

/** Name, dates or status changed: the menu shows them too. */
function handleSaved(updated: EventRead) {
  handleUpdated(updated)
  void authStore.refreshSelectedEvent(updated.id)
}

watch(targetEventId, () => {
  event.value = null
  members.value = []
  invitations.value = []
  joinRequests.value = []
  hours.value = []
  tasks.value = []
  opened.clear()
  opened.add(shownTab.value)
  loadEvent()
})

onMounted(loadEvent)
</script>

<template>
  <!-- One width for every tab, so the heading and the tab row stay put. The map
       editor uses all of it; the other tabs keep the narrower column. -->
  <div class="mx-auto max-w-6xl space-y-6">
    <div class="space-y-2">
      <h1 data-testid="page-heading" class="text-2xl sm:text-3xl font-bold">
        {{ t('duties.events.detail.title') }}
      </h1>
      <p v-if="event" class="flex items-center gap-2 text-muted-foreground">
        <EventLogo :event="event" size="xs" />
        <span class="min-w-0 truncate">{{ event.name }}</span>
      </p>
    </div>

    <!-- Pinned under the top bar, so switching tabs never means scrolling back
         up a long member list. Scrolls sideways on a narrow screen rather than
         wrapping onto a second row. The rule is an inset shadow on the row
         itself, not a border: a scroll container would clip tabs pulled over a
         border with a negative margin, and on the row it stays above the
         scrollbar. That rule is already the line under a pinned bar, so the
         bar's own hairline stays off. -->
    <StickyPageBar class="mt-0 py-0 data-stuck:shadow-none">
      <nav :aria-label="t('duties.events.detail.nav.label')">
        <ScrollRow
          ref="tabRow"
          content-class="items-center gap-2 shadow-[inset_0_-1px_0_var(--border)]"
        >
          <Button
            v-for="tab in tabs"
            :key="tab.key"
            variant="ghost"
            :class="[
              'shrink-0 rounded-none border-b-2',
              shownTab === tab.key ? 'border-primary text-primary' : 'border-transparent',
            ]"
            :aria-current="shownTab === tab.key ? 'page' : undefined"
            :data-testid="`tab-${tab.key}`"
            @click="setTab(tab.key)"
          >
            <component :is="tab.icon" />
            {{ tab.label }}
            <span
              v-if="tab.key === 'people' && joinRequests.length > 0"
              class="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground"
              data-testid="people-tab-badge"
            >
              {{ joinRequests.length }}
            </span>
          </Button>
        </ScrollRow>
      </nav>
    </StickyPageBar>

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
        <RouterLink v-if="authStore.isManager" :to="{ name: 'my-events' }">
          {{ t('admin.events.title') }}
        </RouterLink>
        <RouterLink v-else :to="{ name: 'select-event', query: { mode: 'switch' } }">
          {{ t('duties.events.detail.notFound.action') }}
        </RouterLink>
      </Button>
    </div>

    <LoadError v-else-if="loadError" :message="loadError.message" @retry="loadEvent" />

    <template v-else-if="event && targetEventId">
      <VenueMapEditor
        v-if="shownTab === 'map'"
        :event-id="targetEventId"
        :sandbox="!!event.is_sandbox"
      />

      <!-- Details and the voucher rules hold something typed but not saved yet:
           once opened they stay, only hidden, so a look at another tab keeps it. -->
      <div v-if="opened.has('details')" v-show="shownTab === 'details'" class="max-w-4xl space-y-6">
        <template v-if="canManage">
          <EventEditForm
            ref="editForm"
            :event="event"
            :event-id="targetEventId"
            :tasks="tasks"
            @updated="handleSaved"
            @moved="loadTasks"
          />
          <EventAppearanceSettings :event="event" @updated="handleUpdated" />
          <EventHelpCallSettings ref="helpCalls" :event="event" @updated="handleUpdated" />
        </template>
        <EventDetailsSummary v-else :event="event" />
      </div>
      <div v-if="shownTab === 'people'" class="max-w-4xl space-y-6">
        <EventJoinRequests
          v-if="canManage"
          :event-id="targetEventId"
          :requests="joinRequests"
          @updated="handleJoinRequestsUpdated"
        />
        <EventInvitations
          v-if="canManage"
          :event-id="targetEventId"
          :invitations="invitations"
          @updated="loadInvitations"
        />
        <EventMembers
          :event-id="targetEventId"
          :members="members"
          :can-edit="canManage"
          :is-owner="isOwner"
          :hours-by-user="hoursByUser"
          @updated="loadPeople"
          @left="handleLeft"
        />
        <EventHours
          v-if="canManage"
          :event-id="targetEventId"
          :hours="hours"
          :members="members"
          @updated="loadHours"
        />
      </div>
      <div
        v-if="opened.has('vouchers')"
        v-show="shownTab === 'vouchers'"
        class="max-w-4xl space-y-6"
      >
        <EventVoucherSettings
          ref="voucherRules"
          :event="event"
          :tasks="tasks"
          @updated="handleUpdated"
        />
        <EventVouchers
          v-if="shownTab === 'vouchers'"
          :event-id="targetEventId"
          :members="members"
        />
      </div>
      <EventLocations v-if="shownTab === 'locations'" class="max-w-4xl" :event-id="targetEventId" />
    </template>
  </div>
</template>
