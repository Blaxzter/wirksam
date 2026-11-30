<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { Check, ChevronsLeftRight, ChevronsRightLeft, Trash2, Users, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useDialog } from '@/composables/useDialog'

import Badge from '@/components/ui/badge/Badge.vue'
import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent } from '@/components/ui/card'
import Label from '@/components/ui/label/Label.vue'
import Switch from '@/components/ui/switch/Switch.vue'

import MyAvailabilityCard from '@/components/events/MyAvailabilityCard.vue'
import TeamAvailabilityHeatmap from '@/components/events/TeamAvailabilityHeatmap.vue'

import type { UserAvailabilityRead, UserAvailabilityWithUser } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import {
  buildAvailabilityPayload,
  eventDays,
  eventWindow,
  freshState,
  gridAnchor,
  gridHours,
  hasCellsOutside,
  hydrateAvailability,
  payloadToSource,
} from '@/lib/availability-grid'
import { type StaffingHour, needsByColumn } from '@/lib/staffing'

type AvailabilityType = 'fully_available' | 'specific_dates' | 'time_range'

const { t, locale } = useI18n()
const authStore = useAuthStore()
const { get, post, delete: del } = useAuthenticatedClient()
const { confirmDestructive } = useDialog()

const eventId = computed(() => authStore.selectedEventId ?? null)
const canManage = computed(() => (eventId.value ? authStore.canManageEvent(eventId.value) : false))
const event = computed(() => authStore.selectedEvent)
const myUserId = computed(() => authStore.profile?.id ?? null)

// === Local edit state ===
const mode = ref<AvailabilityType>('specific_dates')
/** The daily window, as hours on the slider's track (22 and 26: 22:00–02:00). */
const dailyFrom = ref(9)
const dailyTo = ref(17)
const dailyTrackStart = ref(0)
const dailyExcluded = ref<Set<number>>(new Set())
const avail = ref<Set<string>>(new Set())
const openForAssignment = ref(false)
const tab = ref<'me' | 'team'>('me')
/** The saved availability is loading (from the first render on, when there is an event). */
const loading = ref(eventId.value !== null)
const showFullDay = ref(false)

const myAvailability = ref<UserAvailabilityRead | null>(null)
const allAvailabilities = ref<UserAvailabilityWithUser[]>([])

// === Date grid derivation ===
const dayKeys = computed<string[]>(() =>
  event.value ? eventDays(event.value.start_date, event.value.end_date) : [],
)
const days = computed<Date[]>(() => dayKeys.value.map((iso) => new Date(`${iso}T00:00:00`)))

// The event's window; one that ends before it starts runs into the next
// morning, and its hours after midnight sit below the evening in each column.
const dayWindow = computed(() =>
  eventWindow(event.value?.default_start_time, event.value?.default_end_time),
)
const hasEventWindow = computed(() => dayWindow.value !== null)
const anchor = computed(() => gridAnchor(dayWindow.value))

// Hour rows shown in the grid: the event's window, or the full day without one.
// "Show full day" expands a windowed grid to all 24 hours.
const hours = computed(() => gridHours(dayWindow.value, showFullDay.value))

const subtitle = computed(() => {
  if (!event.value) return t('duties.availability.subtitle')
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
  const start = new Date(event.value.start_date).toLocaleDateString(locale.value, opts)
  const end = new Date(event.value.end_date).toLocaleDateString(locale.value, opts)
  return `${event.value.name} · ${start} – ${end}`
})

// === Hydrate local state from server ===
function hydrateFromServer(server: UserAvailabilityRead | null) {
  const next = hydrateAvailability(server, dayKeys.value, dayWindow.value)
  mode.value = next.mode
  avail.value = next.cells
  dailyFrom.value = next.from
  dailyTo.value = next.to
  dailyTrackStart.value = next.trackStart
  dailyExcluded.value = next.excluded
  openForAssignment.value = server?.open_for_assignment ?? false
  // Saved hours outside the event's window would otherwise be saved again unseen.
  if (hasCellsOutside(next.cells, dayWindow.value)) showFullDay.value = true
}

// === Build payload from local state ===
function buildPayload() {
  return buildAvailabilityPayload(
    {
      mode: mode.value,
      cells: avail.value,
      from: dailyFrom.value,
      to: dailyTo.value,
      excluded: dailyExcluded.value,
    },
    dayKeys.value,
    anchor.value,
  )
}

// === Dirty tracking (compare what would be saved to what was last loaded) ===
const baselineKey = ref<string>('')
function snapshotKey(): string {
  return JSON.stringify({ ...buildPayload(), open: openForAssignment.value })
}
const isDirty = computed(() => snapshotKey() !== baselineKey.value)

/** Hours with open places next to who has time (organisers' heatmap row). */
const staffingNeeds = ref<StaffingHour[]>([])
const needs = computed(() =>
  dayKeys.value.length > 0
    ? needsByColumn(
        staffingNeeds.value,
        dayKeys.value[0],
        anchor.value,
        dayKeys.value.length,
        hours.value,
      )
    : null,
)

async function loadData() {
  if (!eventId.value) return
  // Until the saved availability is in, the editor takes no input: hydrating
  // would overwrite a mode picked in the meantime and leave nothing to save.
  loading.value = true
  try {
    try {
      const res = await get<{ data: UserAvailabilityRead }>({
        url: `/events/${eventId.value}/availability/me`,
      })
      myAvailability.value = res.data
    } catch {
      myAvailability.value = null
    }
    hydrateFromServer(myAvailability.value)
    baselineKey.value = snapshotKey()
    loading.value = false

    if (canManage.value) {
      try {
        const res = await get<{ data: UserAvailabilityWithUser[] }>({
          url: `/events/${eventId.value}/availabilities`,
        })
        allAvailabilities.value = res.data
      } catch {
        allAvailabilities.value = []
      }
      try {
        const res = await get<{ data: StaffingHour[] }>({
          url: `/events/${eventId.value}/staffing-needs`,
        })
        staffingNeeds.value = res.data
      } catch {
        staffingNeeds.value = []
      }
    }
  } finally {
    loading.value = false
  }
}

async function saveChanges() {
  if (!eventId.value) return
  try {
    const res = await post<{ data: UserAvailabilityRead }>({
      url: `/events/${eventId.value}/availability`,
      body: { ...buildPayload(), open_for_assignment: openForAssignment.value },
    })
    myAvailability.value = res.data
    hydrateFromServer(res.data)
    baselineKey.value = snapshotKey()
    toast.success(t('duties.availability.update'))
    if (canManage.value) await loadData()
  } catch (error) {
    toastApiError(error)
  }
}

async function clearAll() {
  if (mode.value === 'specific_dates') {
    avail.value = new Set()
    return
  }
  if (mode.value === 'time_range') {
    const fresh = freshState(dayWindow.value)
    dailyFrom.value = fresh.from
    dailyTo.value = fresh.to
    dailyTrackStart.value = fresh.trackStart
    dailyExcluded.value = new Set()
    return
  }
}

async function removeAvailability() {
  if (!eventId.value) return
  const confirmed = await confirmDestructive(t('duties.availability.removeConfirm'))
  if (!confirmed) return
  try {
    await del({ url: `/events/${eventId.value}/availability/me` })
    myAvailability.value = null
    hydrateFromServer(null)
    baselineKey.value = snapshotKey()
    toast.success(t('duties.availability.remove'))
    if (canManage.value) await loadData()
  } catch (error) {
    toastApiError(error)
  }
}

watch(eventId, loadData)
onMounted(loadData)

// The heatmap shows your own row from what you are editing, saved or not.
const selfSource = computed(() => payloadToSource(buildPayload()))
</script>

<template>
  <div data-testid="availability-view" class="mx-auto w-full max-w-6xl space-y-4">
    <!-- Title + actions -->
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 space-y-2">
        <h1 data-testid="page-heading" class="text-2xl sm:text-3xl font-bold tracking-tight">
          {{ t('duties.availability.title') }}
        </h1>
        <p class="text-muted-foreground">{{ subtitle }}</p>
      </div>
      <div class="flex shrink-0 gap-2">
        <Button
          v-if="myAvailability"
          variant="ghost"
          size="sm"
          data-testid="btn-remove-availability"
          class="text-destructive"
          @click="removeAvailability"
        >
          <Trash2 class="size-4 sm:mr-1.5" />
          <span class="hidden sm:inline">{{ t('duties.availability.remove') }}</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          :disabled="!isDirty"
          data-testid="btn-clear-all"
          @click="clearAll"
        >
          <X class="size-4 sm:mr-1.5" />
          <span class="hidden sm:inline">{{ t('duties.availability.clearAll') }}</span>
        </Button>
        <Button size="sm" :disabled="!isDirty" data-testid="btn-save" @click="saveChanges">
          <Check class="size-4 sm:mr-1.5" />
          <span class="hidden sm:inline">{{ t('duties.availability.saveChanges') }}</span>
        </Button>
      </div>
    </div>

    <Badge v-if="isDirty" variant="secondary" class="sm:hidden">
      {{ t('duties.availability.unsavedHint') }}
    </Badge>

    <!-- Mobile tab toggle (desktop shows both stacked) -->
    <div v-if="canManage" class="md:hidden">
      <div class="bg-muted/60 flex rounded-lg p-1">
        <button
          v-for="(tabKey, idx) in ['me', 'team'] as const"
          :key="tabKey"
          class="flex-1 rounded-md py-1.5 text-[12px] font-semibold transition-colors"
          :class="tab === tabKey ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'"
          :data-testid="`tab-${tabKey}`"
          @click="tab = tabKey"
        >
          {{
            idx === 0
              ? t('duties.availability.meTab')
              : t('duties.availability.teamTab', { count: allAvailabilities.length })
          }}
        </button>
      </div>
    </div>

    <!-- My availability card — visible always on desktop; hidden on mobile when team tab active -->
    <Card
      data-testid="section-my-availability"
      class="overflow-hidden"
      :class="canManage && tab === 'team' ? 'hidden md:block' : ''"
      :aria-busy="loading || undefined"
    >
      <CardContent class="p-4 sm:p-5">
        <div v-if="hasEventWindow && mode === 'specific_dates'" class="mb-3 flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            data-testid="btn-toggle-full-day"
            @click="showFullDay = !showFullDay"
          >
            <component
              :is="showFullDay ? ChevronsRightLeft : ChevronsLeftRight"
              class="size-4 sm:mr-1.5"
            />
            <span class="hidden sm:inline">
              {{
                showFullDay
                  ? t('duties.availability.collapseToEventHours')
                  : t('duties.availability.showOutsideEventHours')
              }}
            </span>
          </Button>
        </div>
        <MyAvailabilityCard
          v-model:mode="mode"
          v-model:avail="avail"
          v-model:dailyFrom="dailyFrom"
          v-model:dailyTo="dailyTo"
          v-model:dailyExcluded="dailyExcluded"
          :days="days"
          :hours="hours"
          :daily-track-start="dailyTrackStart"
          :disabled="loading"
        />
        <div class="mt-5 flex items-start justify-between gap-4 border-t pt-4">
          <div class="min-w-0 space-y-0.5">
            <Label for="availability-open-for-assignment" class="text-sm font-semibold">
              {{ t('duties.availability.openForAssignment') }}
            </Label>
            <p id="availability-open-for-assignment-hint" class="text-muted-foreground text-xs">
              {{
                openForAssignment
                  ? t('duties.availability.openForAssignmentOn')
                  : t('duties.availability.openForAssignmentOff')
              }}
            </p>
          </div>
          <Switch
            id="availability-open-for-assignment"
            :model-value="openForAssignment"
            :disabled="loading"
            aria-describedby="availability-open-for-assignment-hint"
            class="mt-0.5"
            data-testid="switch-open-for-assignment"
            @update:model-value="(v: boolean) => (openForAssignment = v)"
          />
        </div>
      </CardContent>
    </Card>

    <!-- Team availability card (managers only) — hidden on mobile when me tab active -->
    <Card
      v-if="canManage"
      data-testid="section-admin-availabilities"
      :class="tab === 'me' ? 'hidden md:block' : ''"
    >
      <CardContent class="p-4 sm:p-5">
        <div class="space-y-3">
          <div class="flex items-center gap-2.5">
            <Users class="text-muted-foreground size-5" />
            <h2 class="text-base font-semibold tracking-tight">
              {{ t('duties.availability.teamTitle') }}
            </h2>
            <Badge variant="outline">
              {{ allAvailabilities.length }} {{ t('duties.availability.people') }}
            </Badge>
          </div>

          <p v-if="allAvailabilities.length === 0" class="text-muted-foreground text-sm">
            {{ t('duties.availability.teamEmpty') }}
          </p>

          <TeamAvailabilityHeatmap
            v-else
            :days="days"
            :hours="hours"
            :members="allAvailabilities"
            :anchor="anchor"
            :needs="needs"
            :current-user-id="myUserId"
            :self-source="selfSource"
          />
        </div>
      </CardContent>
    </Card>
  </div>
</template>
