<script setup lang="ts">
/**
 * The first page of an event's admin area: what waits for the organiser, what
 * is still to set up (before the event) or left to do (after it), and what the
 * other pages are for. Built from what the area has loaded anyway; how well the
 * shifts are staffed stays on the dashboard.
 *
 * The task list and the task form always work on the event the app has open.
 * A row leads there only when that is this one, so nothing here changes the
 * open event without saying so.
 */
import { computed } from 'vue'

import { CheckCircle2, ChevronRight, Circle, Globe, Lock } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { type RouteLocationRaw, RouterLink } from 'vue-router'

import { useAreaNav } from '@/composables/useAreaNav'
import { useFormatters } from '@/composables/useFormatters'
import { teamsPageLocation } from '@/composables/useTeams'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

import AttentionRow from '@/components/dashboard/AttentionRow.vue'
import LoadError from '@/components/utils/LoadError.vue'

import type {
  EventInvitationRead,
  EventJoinRequestRead,
  EventRead,
  TaskRead,
} from '@/client/types.gen'
import { manageRoute } from '@/lib/areas'
import { type AfterKey, type StepKey, type WaitingKey, manageOverview } from '@/lib/manage-overview'
import { parseServerDate } from '@/lib/server-time'
import { statusVariant } from '@/lib/status'

const props = defineProps<{
  event: EventRead
  tasks: TaskRead[]
  invitations: EventInvitationRead[]
  joinRequests: EventJoinRequestRead[]
  /** They could not be loaded, so nobody knows whether somebody is waiting. */
  requestsFailed?: boolean
  usesVouchers: boolean
  /** The event the app has open, whichever that is; one that is over does not open. */
  selectedEvent: { id: string; name: string; is_expired?: boolean } | null
  /** Belongs to the event, not just let in as a superadmin. */
  isMember: boolean
}>()

const emit = defineEmits<{ retryRequests: [] }>()

const { t } = useI18n()
const { formatDaySpan } = useFormatters()

const isSelected = computed(() => props.selectedEvent?.id === props.event.id)
const openInApp = computed<RouteLocationRaw>(() => ({
  name: 'event-open',
  params: { eventId: props.event.id },
}))
const offersOpening = computed(() => !isSelected.value && !props.event.is_expired && props.isMember)

/** Past its date an invitation no longer works, but stays listed until it is withdrawn. */
function stillWorks(invitation: EventInvitationRead): boolean {
  const expires = parseServerDate(invitation.expires_at)
  return !expires || expires > new Date()
}

const overview = computed(() =>
  manageOverview({
    event: props.event,
    taskCount: props.tasks.length,
    draftCount: props.tasks.filter((task) => task.status === 'draft').length,
    invitationCount: props.invitations.filter(stillWorks).length,
    joinRequestCount: props.joinRequests.length,
    usesVouchers: props.usesVouchers,
    isSelected: isSelected.value,
  }),
)
const doneSteps = computed(() => overview.value.steps.filter((step) => step.done).length)

const waitingLinks = computed<Record<WaitingKey, RouteLocationRaw>>(() => ({
  requests: manageRoute(props.event.id, 'people'),
  teams: teamsPageLocation(props.event.id),
  drafts: { name: 'tasks' },
}))
const stepLinks = computed<Record<StepKey, RouteLocationRaw>>(() => ({
  publish: manageRoute(props.event.id, 'details'),
  task: isSelected.value ? { name: 'task-create' } : openInApp.value,
  people: manageRoute(props.event.id, 'people'),
}))
const afterLinks = computed<Record<AfterKey, RouteLocationRaw>>(() => ({
  hours: manageRoute(props.event.id, 'hours'),
  vouchers: manageRoute(props.event.id, 'vouchers'),
  clone: { name: 'event-clone', params: { sourceId: props.event.id } },
}))

/** The menu's other entries, so both always list the same pages with the same icons. */
const { items } = useAreaNav()
const pages = computed(() =>
  items.value
    .filter((item) => item.routeName !== 'manage-overview')
    .map((item) => ({ ...item, section: item.routeName.replace('manage-', '') })),
)

const LIST = 'divide-y overflow-hidden rounded-xl border bg-card text-card-foreground'
const ROW = 'flex min-h-13 items-center gap-3 px-4 py-2.5 text-sm'
// The ring is drawn inside: the list clips at its rounded corners.
const LINK_ROW = `${ROW} transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset`
</script>

<template>
  <div data-testid="manage-overview" class="@container space-y-6">
    <p class="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
      <span>{{ formatDaySpan(event.start_date, event.end_date) }}</span>
      <Badge :variant="statusVariant(event.status)">
        {{ t(`duties.events.statuses.${event.status ?? 'draft'}`) }}
      </Badge>
      <Badge variant="outline">
        <component :is="event.visibility === 'public' ? Globe : Lock" aria-hidden="true" />
        {{ t(`duties.events.visibility.${event.visibility ?? 'private'}.label`) }}
      </Badge>
      <span>
        {{
          t(
            'duties.events.members.count',
            { count: event.member_count ?? 0 },
            event.member_count ?? 0,
          )
        }}
      </span>
    </p>

    <section aria-labelledby="overview-waiting-title" class="space-y-2">
      <h2 id="overview-waiting-title" class="text-lg font-semibold">
        {{ t('areas.event.overview.waitingTitle') }}
      </h2>
      <!-- Not "nothing is waiting": that would be a guess. -->
      <LoadError
        v-if="requestsFailed"
        :message="t('areas.event.overview.requestsFailed')"
        data-testid="overview-requests-failed"
        @retry="emit('retryRequests')"
      />
      <ul
        v-if="overview.waiting.length > 0"
        class="rounded-xl border bg-card px-2 py-1.5 text-card-foreground"
      >
        <li v-for="{ key, count } in overview.waiting" :key="key">
          <AttentionRow
            :to="waitingLinks[key]"
            :count="count"
            :data-testid="`overview-waiting-${key}`"
          >
            {{ t(`areas.event.overview.waiting.${key}`, count) }}
          </AttentionRow>
        </li>
      </ul>
      <p
        v-else-if="!requestsFailed"
        data-testid="overview-nothing-waiting"
        class="text-sm text-muted-foreground"
      >
        {{ t('areas.event.overview.nothingWaiting') }}
      </p>
    </section>

    <section
      v-if="overview.steps.length > 0"
      aria-labelledby="overview-setup-title"
      class="space-y-2"
    >
      <div class="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="overview-setup-title" class="text-lg font-semibold">
          {{ t('areas.event.overview.setupTitle') }}
        </h2>
        <p class="text-sm text-muted-foreground">
          {{
            t('areas.event.overview.setupProgress', {
              done: doneSteps,
              total: overview.steps.length,
            })
          }}
        </p>
      </div>
      <ul :class="LIST">
        <li v-for="{ key, done } in overview.steps" :key="key">
          <div v-if="done" :class="ROW" :data-testid="`overview-step-${key}`" data-done="true">
            <CheckCircle2 class="size-5 shrink-0 text-primary" aria-hidden="true" />
            <span class="min-w-0 flex-1 text-muted-foreground">
              {{ t(`areas.event.overview.steps.${key}.title`) }}
              <span class="sr-only">({{ t('areas.event.overview.stepDone') }})</span>
            </span>
          </div>
          <RouterLink
            v-else
            :to="stepLinks[key]"
            :class="LINK_ROW"
            :data-testid="`overview-step-${key}`"
            data-done="false"
          >
            <Circle class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 flex-1">
              <span class="block font-medium">
                {{ t(`areas.event.overview.steps.${key}.title`) }}
              </span>
              {{ ' ' }}
              <span class="block text-muted-foreground">
                {{ t(`areas.event.overview.steps.${key}.hint`) }}
                <template v-if="key === 'task' && !isSelected">
                  {{ t('areas.event.overview.opensInApp') }}
                </template>
              </span>
            </span>
            <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
    </section>

    <section
      v-if="overview.after.length > 0"
      aria-labelledby="overview-after-title"
      class="space-y-2"
    >
      <h2 id="overview-after-title" class="text-lg font-semibold">
        {{ t('areas.event.overview.afterTitle') }}
      </h2>
      <ul :class="LIST">
        <li v-for="key in overview.after" :key="key">
          <RouterLink
            :to="afterLinks[key]"
            :class="LINK_ROW"
            :data-testid="`overview-after-${key}`"
          >
            <span class="min-w-0 flex-1 font-medium">
              {{ t(`areas.event.overview.after.${key}`) }}
            </span>
            <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
    </section>

    <section aria-labelledby="overview-pages-title" class="space-y-2">
      <h2 id="overview-pages-title" class="text-lg font-semibold">
        {{ t('areas.event.overview.pagesTitle') }}
      </h2>
      <!-- Rows of one list where it is narrow, a card for each where there is room. -->
      <ul
        class="divide-y overflow-hidden rounded-xl border bg-card text-card-foreground @lg:grid @lg:grid-cols-2 @lg:gap-3 @lg:divide-y-0 @lg:overflow-visible @lg:rounded-none @lg:border-0 @lg:bg-transparent @3xl:grid-cols-3"
      >
        <li v-for="page in pages" :key="page.routeName">
          <RouterLink
            :to="page.to"
            class="flex h-full min-h-13 items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset @lg:items-start @lg:rounded-xl @lg:border @lg:bg-card @lg:p-4 @lg:hover:border-primary/50"
            :data-testid="`overview-page-${page.routeName}`"
          >
            <span
              class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
            >
              <component :is="page.icon" class="size-4.5" aria-hidden="true" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block font-semibold">{{ t(page.labelKey) }}</span>
              {{ ' ' }}
              <span class="mt-0.5 block leading-snug text-muted-foreground">
                {{ t(`areas.event.about.${page.section}`) }}
              </span>
            </span>
            <ChevronRight
              class="size-4 shrink-0 text-muted-foreground @lg:hidden"
              aria-hidden="true"
            />
          </RouterLink>
        </li>
      </ul>
    </section>

    <div
      v-if="offersOpening"
      data-testid="overview-other-event"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3"
    >
      <p class="min-w-0 text-sm break-words text-muted-foreground">
        {{
          selectedEvent && !selectedEvent.is_expired
            ? t('areas.event.overview.otherEvent', { name: selectedEvent.name })
            : t('areas.event.overview.noEvent')
        }}
      </p>
      <Button as-child variant="outline">
        <RouterLink :to="openInApp" data-testid="btn-open-in-app">
          {{ t('areas.event.overview.openInApp') }}
        </RouterLink>
      </Button>
    </div>
  </div>
</template>
