<script setup lang="ts">
import { computed, nextTick, onMounted, ref, toRaw, watch } from 'vue'

import type { DateValue } from '@internationalized/date'
import { getLocalTimeZone, parseDate, today } from '@internationalized/date'
import { ArrowLeft, CalendarDays, CalendarPlus, Clock, Mail, Plus, Users, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useFormatters } from '@/composables/useFormatters'
import {
  type RemainderMode,
  type ScheduleConfig,
  eachDateInRange,
  useShiftPreview,
} from '@/composables/useShiftPreview'

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import Badge from '@/components/ui/badge/Badge.vue'
import Button from '@/components/ui/button/Button.vue'
import { DatePicker } from '@/components/ui/date-picker'
import Input from '@/components/ui/input/Input.vue'
import Label from '@/components/ui/label/Label.vue'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import Textarea from '@/components/ui/textarea/Textarea.vue'

import EventMemberPicker from '@/components/events/EventMemberPicker.vue'
import TeamPicker from '@/components/events/teams/TeamPicker.vue'
import LocationPicker from '@/components/locations/LocationPicker.vue'
import ScheduleConfigForm from '@/components/tasks/ScheduleConfigForm.vue'
import ShiftPreviewGrid from '@/components/tasks/ShiftPreviewGrid.vue'
import WizardSectionHeader from '@/components/tasks/WizardSectionHeader.vue'
import TaskVoucherSettingsFields from '@/components/tasks/vouchers/TaskVoucherSettingsFields.vue'

import type {
  EventListResponse,
  EventMemberRead,
  EventRead,
  TaskCreateWithShiftsResponse,
} from '@/client/types.gen'
import { normalizeApiError, toastApiError } from '@/lib/api-errors'
import { isScheduleComplete } from '@/lib/schedule'

const { t } = useI18n()
const { formatDateLabel } = useFormatters()
const route = useRoute()
const router = useRouter()
const { get, post } = useAuthenticatedClient()
const authStore = useAuthStore()

// Prefill task event from query param (e.g. when creating from EventDetailView)
const prefillGroupId = route.query.eventId as string | undefined

// --- Form state ---
const name = ref('')
const description = ref('')
const location = ref('')
const locationId = ref<string | null>(null)
const category = ref('')
const teamId = ref<string | null>(null)
/** People in charge, picked from the chosen event's members. */
const managers = ref<EventMemberRead[]>([])
/** Addresses to invite to be in charge, typed into the same field. */
const managerEmails = ref<string[]>([])
/** Addresses the server refused as no address at all; their chips are marked. */
const refusedEmails = ref<string[]>([])
/** As many as `manager_emails` takes in one create (`TaskCreateWithShifts`). */
const MAX_MANAGER_EMAILS = 20
// Vouchers: how many a shift earns and whether the task takes them.
const vouchersPerShift = ref(0)
const isVoucherPoint = ref(false)
const eventMembers = ref<EventMemberRead[]>([])

// Task event
const isScopedManagerOnly = computed(() => !authStore.isAdmin && authStore.isEventManager)
const eventMode = ref<'none' | 'existing' | 'new'>(isScopedManagerOnly.value ? 'existing' : 'none')
const selectedEventId = ref<string>('')
const events = ref<EventRead[]>([])
const newEventName = ref('')
const newEventDescription = ref('')
const newEventStartDate = ref<DateValue>()
const newEventEndDate = ref<DateValue>()

// Dates
const dateMode = ref<'single' | 'range' | 'specific'>('single')
const singleDate = ref<DateValue>()
const rangeStartDate = ref<DateValue>()
const rangeEndDate = ref<DateValue>()
const specificDates = ref<DateValue[]>([])
const specificDatePicker = ref<DateValue>()

// Computed effective start/end dates (derived from date mode)
const startDate = computed((): DateValue | undefined => {
  if (dateMode.value === 'single') return singleDate.value
  if (dateMode.value === 'range') return rangeStartDate.value
  if (dateMode.value === 'specific' && specificDates.value.length > 0) {
    const raw = specificDates.value.map((d) => toRaw(d) as DateValue)
    let min = raw[0]
    for (const d of raw) {
      if (d.compare(min) < 0) min = d
    }
    return min
  }
  return undefined
})

const endDate = computed((): DateValue | undefined => {
  if (dateMode.value === 'single') return singleDate.value
  if (dateMode.value === 'range') return rangeEndDate.value
  if (dateMode.value === 'specific' && specificDates.value.length > 0) {
    const raw = specificDates.value.map((d) => toRaw(d) as DateValue)
    let max = raw[0]
    for (const d of raw) {
      if (d.compare(max) > 0) max = d
    }
    return max
  }
  return undefined
})

// Date constraints from task event
const selectedEvent = computed(() => {
  if (eventMode.value === 'existing' && selectedEventId.value) {
    return events.value.find((g) => g.id === selectedEventId.value)
  }
  return null
})

const eventMinDate = computed(() => {
  if (selectedEvent.value) return parseDate(selectedEvent.value.start_date)
  if (eventMode.value === 'new' && newEventStartDate.value) return newEventStartDate.value
  return undefined
})

const eventMaxDate = computed(() => {
  if (selectedEvent.value) return parseDate(selectedEvent.value.end_date)
  if (eventMode.value === 'new' && newEventEndDate.value) return newEventEndDate.value
  return undefined
})

const hasEventDateConstraint = computed(() => !!eventMinDate.value && !!eventMaxDate.value)

// Add specific date
const addSpecificDate = () => {
  if (!specificDatePicker.value) return
  const newDate = toRaw(specificDatePicker.value)
  const already = specificDates.value.some((d) => toRaw(d).compare(newDate) === 0)
  if (!already) {
    specificDates.value.push(newDate)
    specificDates.value.sort((a, b) => (toRaw(a) as DateValue).compare(toRaw(b) as DateValue))
  }
  specificDatePicker.value = undefined
}

const removeSpecificDate = (index: number) => {
  specificDates.value.splice(index, 1)
}

// Clear dates when mode changes
watch(dateMode, () => {
  singleDate.value = undefined
  rangeStartDate.value = undefined
  rangeEndDate.value = undefined
  specificDates.value = []
  specificDatePicker.value = undefined
  overrides.value = []
})

// Locations belong to one event, so the picker only offers them once an
// existing event is chosen.
const locationEventId = computed(() =>
  eventMode.value === 'existing' && selectedEventId.value ? selectedEventId.value : null,
)
// A location of the previous event would be refused; keep its name as text.
watch(locationEventId, () => {
  locationId.value = null
  // Teams belong to one event too, and have no text to fall back on.
  teamId.value = null
  // So do the people who can be put in charge.
  managers.value = []
  managerEmails.value = []
  refusedEmails.value = []
})

// The chosen event's roster, to pick people in charge from.
watch(
  locationEventId,
  async (id) => {
    eventMembers.value = []
    if (!id) return
    try {
      const res = await get<{ data: EventMemberRead[] }>({ url: `/events/${id}/members` })
      if (locationEventId.value === id) eventMembers.value = res.data
    } catch {
      // Not worth blocking the form for: the section just has nobody to offer.
    }
  },
  { immediate: true },
)

const pickedManagerIds = computed(() =>
  Object.fromEntries(
    managers.value.map((m) => [m.user_id, t('duties.tasks.managers.alreadyInCharge')]),
  ),
)

function addManager(member: EventMemberRead) {
  if (!managers.value.some((m) => m.user_id === member.user_id)) managers.value.push(member)
}

function removeManager(userId: string) {
  managers.value = managers.value.filter((m) => m.user_id !== userId)
}

/**
 * The picker only offers addresses no member has; the server decides the rest.
 * Past the limit the whole create would be refused, so the field says so here.
 */
function addManagerEmail(email: string) {
  const lower = email.toLocaleLowerCase()
  if (managerEmails.value.some((e) => e.toLocaleLowerCase() === lower)) return
  if (managerEmails.value.length >= MAX_MANAGER_EMAILS) {
    toast.warning(t('duties.tasks.managers.createEmailLimit', { count: MAX_MANAGER_EMAILS }))
    return
  }
  managerEmails.value.push(email)
}

function removeManagerEmail(email: string) {
  managerEmails.value = managerEmails.value.filter((e) => e !== email)
  refusedEmails.value = refusedEmails.value.filter((e) => e !== email)
}

/**
 * The addresses a 422 refused, found by their place in what was sent. The
 * picker's check is loose on purpose and the server has the last word; this
 * turns its answer into the address the organiser typed, instead of a raw
 * validation message.
 */
function refusedManagerEmails(error: unknown, sent: string[]): string[] {
  const { status, errors } = normalizeApiError(error)
  if (status !== 422 || !errors) return []
  return errors.flatMap(({ loc }) => {
    const [where, field, index] = loc
    const email =
      where === 'body' && field === 'manager_emails' && typeof index === 'number'
        ? sent[index]
        : undefined
    return email ? [email] : []
  })
}

/**
 * Say what the invitations did. The task exists either way: an address
 * refused by a daily limit or a demo is listed instead of failing the form.
 * A demo can never invite, so it is not told to try again later.
 */
function reportManagerInvites(results: TaskCreateWithShiftsResponse['manager_invites']) {
  const invited = (results ?? []).filter((r) => r.status === 'invited').length
  if (invited > 0) {
    toast.success(t('duties.events.invitations.sent', { count: invited }, invited))
  }
  const skipped = (results ?? []).filter((r) => r.status === 'skipped')
  const emails = (reason: 'demo' | 'later') =>
    skipped
      .filter((r) => (r.skipped_reason === 'sandbox') === (reason === 'demo'))
      .map((r) => r.email ?? '')
      .join(', ')
  const inDemo = emails('demo')
  if (inDemo) toast.warning(t('duties.tasks.managers.createSkippedDemo', { emails: inDemo }))
  const later = emails('later')
  if (later) toast.warning(t('duties.tasks.managers.createSkipped', { emails: later }))
}

// Clear dates when event changes (constraints may have changed)
watch([eventMode, selectedEventId], () => {
  singleDate.value = undefined
  rangeStartDate.value = undefined
  rangeEndDate.value = undefined
  specificDates.value = []
})

// Schedule
const defaultStartTime = ref('10:00')
const defaultEndTime = ref('18:00')
const shiftDurationMinutes = ref(30)
const peoplePerShift = ref(2)
const remainderMode = ref<RemainderMode>('drop')
const overrides = ref<Array<{ date: string; startTime: string; endTime: string }>>([])

// UI state
const submitting = ref(false)
const activeSection = ref('details')

const sections = ['details', 'event', 'dates', 'schedule', 'preview'] as const

const isDetailsValid = computed(() => {
  return !!name.value.trim()
})

const isEventValid = computed(() => {
  if (eventMode.value === 'existing') return !!selectedEventId.value
  if (eventMode.value === 'new') {
    return !!newEventName.value.trim() && !!newEventStartDate.value && !!newEventEndDate.value
  }
  return true
})

const isDatesValid = computed(() => {
  if (dateMode.value === 'single') return !!singleDate.value
  if (dateMode.value === 'range') return !!rangeStartDate.value && !!rangeEndDate.value
  if (dateMode.value === 'specific') return specificDates.value.length > 0
  return false
})

/** Complete, and the plan yields shifts: a preview without any is a dead end. */
const isScheduleValid = computed(
  () =>
    isScheduleComplete({
      startTime: defaultStartTime.value,
      endTime: defaultEndTime.value,
      shiftMinutes: shiftDurationMinutes.value,
      people: peoplePerShift.value,
      exceptions: overrides.value,
    }) &&
    // Before a day is chosen there is nothing to count, only the times to judge.
    (!isDatesValid.value || previewShifts.value.length > 0),
)

const sectionValid: Record<string, () => boolean> = {
  details: () => isDetailsValid.value,
  event: () => isEventValid.value,
  dates: () => isDatesValid.value,
  schedule: () => isScheduleValid.value,
}

const isCurrentSectionValid = computed(() => {
  const check = sectionValid[activeSection.value]
  return check ? check() : true
})

const goToNext = async () => {
  const idx = sections.indexOf(activeSection.value as (typeof sections)[number])
  if (idx >= sections.length - 1) return
  const next = sections[idx + 1]
  activeSection.value = next
  // "Next" folds away with its section: go on from the one that opened.
  await nextTick()
  document
    .querySelector<HTMLElement>(`[data-wizard-section="${next}"] [data-slot="accordion-trigger"]`)
    ?.focus()
}

// --- Shift preview ---
const scheduleConfig = computed<ScheduleConfig>(() => ({
  eventName: name.value || 'Task',
  startDate: startDate.value?.toString() ?? '',
  endDate: endDate.value?.toString() ?? '',
  specificDates:
    dateMode.value === 'specific' ? specificDates.value.map((d) => d.toString()) : undefined,
  defaultStartTime: defaultStartTime.value,
  defaultEndTime: defaultEndTime.value,
  shiftDurationMinutes: shiftDurationMinutes.value,
  peoplePerShift: peoplePerShift.value,
  remainderMode: remainderMode.value,
  overrides: overrides.value,
}))

const {
  previewShifts,
  totalShifts,
  totalDays,
  shiftsByDate,
  hasRemainder,
  excludedShifts,
  toggleShiftExclusion,
  isShiftExcluded,
} = useShiftPreview(scheduleConfig)

/** "4 shifts across 2 days", each number with its own singular. */
const previewSummary = computed(() =>
  t('duties.tasks.createView.preview.summary', {
    shifts: t('duties.tasks.detail.shiftsCount', { count: totalShifts.value }, totalShifts.value),
    days: t('duties.tasks.createView.preview.days', { count: totalDays.value }, totalDays.value),
  }),
)

// --- Date sync ---
watch(rangeStartDate, (val) => {
  if (val && rangeEndDate.value && rangeEndDate.value.compare(val) < 0) {
    rangeEndDate.value = undefined
  }
})

// --- Load task events ---
const loadEvents = async () => {
  try {
    const response = await get<{ data: EventListResponse }>({
      url: '/events/',
      query: { limit: 100 },
    })
    let items = response.data.items

    // Scoped event managers can only create tasks in their managed events
    const managedIds = authStore.managedEventIds
    if (!authStore.isAdmin && managedIds.length > 0) {
      items = items.filter((g) => managedIds.includes(g.id))
    }

    events.value = items

    // The event named in the address, else the one open in the app.
    const preset = [prefillGroupId, authStore.selectedEventId].find((id) =>
      events.value.some((g) => g.id === id),
    )
    if (preset) {
      eventMode.value = 'existing'
      selectedEventId.value = preset
    }
  } catch {
    // Non-critical, just won't have events to select from
  }
}

/**
 * Fill the form with a worked example, for the guided tour only.
 *
 * Verified necessary: `name` starts `''` and `singleDate` `undefined`, so
 * `totalShifts` is 0 and the preview section renders its `preview.noShifts`
 * empty state — the manager tour's most persuasive screen would otherwise
 * describe an empty box.
 *
 * The reka-ui DatePicker is never driven by clicking; the values are written
 * straight into the refs.
 *
 * The two `nextTick`s are load-bearing: `watch([eventMode, selectedEventId])`
 * and `watch(dateMode)` both clear every date ref, and they flush *after* the
 * assignment that triggered them. Writing the dates in the same tick means
 * watching them be wiped a moment later.
 */
const applyTourPrefill = async () => {
  if (route.query.tour !== 'prefill') return
  // The one gate that matters: a real organiser must never find their form
  // filled in behind their back, whatever ends up in the query string.
  if (!authStore.profile?.is_sandbox) return
  const untouched =
    !name.value.trim() &&
    !singleDate.value &&
    !rangeStartDate.value &&
    !rangeEndDate.value &&
    specificDates.value.length === 0
  if (!untouched) return

  const eventId = authStore.selectedEventId
  const event = eventId ? events.value.find((e) => e.id === eventId) : undefined
  if (!event) return

  eventMode.value = 'existing'
  selectedEventId.value = event.id
  await nextTick()

  dateMode.value = 'range'
  await nextTick()

  const min = parseDate(event.start_date)
  const max = parseDate(event.end_date)
  const from = today(getLocalTimeZone())
  const start = from.compare(min) < 0 ? min : from
  const threeDays = start.add({ days: 2 })
  rangeStartDate.value = start
  rangeEndDate.value = threeDays.compare(max) > 0 ? max : threeDays

  name.value = t('duties.tasks.createView.tourExample.name')
  location.value = t('duties.tasks.createView.tourExample.location')
  description.value = t('duties.tasks.createView.tourExample.description')
  // 10:00–18:00 in two-hour blocks over three days = 12 shifts: enough for the
  // preview to be convincing, few enough to read, and the same block length the
  // seeded tasks use, so the example looks native.
  shiftDurationMinutes.value = 120
  peoplePerShift.value = 2
}

onMounted(async () => {
  await loadEvents()
  await applyTourPrefill()
})

// --- Available dates for exceptions ---
const availableDates = computed(() => {
  if (!startDate.value || !endDate.value) return []

  if (dateMode.value === 'specific') {
    return specificDates.value
      .map((d) => d.toString())
      .filter((dateStr) => !overrides.value.some((o) => o.date === dateStr))
  }

  return eachDateInRange(startDate.value.toString(), endDate.value.toString()).filter(
    (dateStr) => !overrides.value.some((o) => o.date === dateStr),
  )
})

// --- Form validation ---
const isValid = computed(() => {
  return (
    isDetailsValid.value &&
    isEventValid.value &&
    isDatesValid.value &&
    isScheduleValid.value &&
    totalShifts.value > 0
  )
})

// --- Submit ---
const handleSubmit = async () => {
  if (!isValid.value || submitting.value) return
  submitting.value = true
  // Kept to match a refusal back to the address it was about.
  const sentEmails = locationEventId.value ? [...managerEmails.value] : []

  try {
    const inEvent = eventMode.value !== 'none'
    const body: Record<string, unknown> = {
      name: name.value,
      description: description.value || null,
      start_date: startDate.value!.toString(),
      end_date: endDate.value!.toString(),
      location_id: locationEventId.value ? locationId.value : null,
      location: location.value || null,
      category: category.value || null,
      team_id: locationEventId.value ? teamId.value : null,
      manager_ids: locationEventId.value ? managers.value.map((m) => m.user_id) : [],
      manager_emails: sentEmails,
      // Only inside an event, where the section is shown: switching to "No
      // event" afterwards must not leave a task its creator cannot reset.
      vouchers_per_shift: inEvent ? vouchersPerShift.value || 0 : 0,
      is_voucher_point: inEvent && isVoucherPoint.value,
      schedule: {
        default_start_time: defaultStartTime.value + ':00',
        default_end_time: defaultEndTime.value + ':00',
        shift_duration_minutes: shiftDurationMinutes.value,
        people_per_shift: peoplePerShift.value,
        remainder_mode: remainderMode.value,
        overrides: overrides.value
          .filter((o) => o.date)
          .map((o) => ({
            date: o.date,
            start_time: o.startTime + ':00',
            end_time: o.endTime + ':00',
          })),
        excluded_shifts: Array.from(excludedShifts.value).map((key) => {
          const [date, start_time, end_time] = key.split('|')
          return { date, start_time: start_time + ':00', end_time: end_time + ':00' }
        }),
        // Without this the backend walks every day between start_date and
        // end_date, so the gap days between hand-picked dates get shifts the
        // preview never showed (#144).
        specific_dates:
          dateMode.value === 'specific' ? specificDates.value.map((d) => d.toString()) : null,
      },
    }

    if (eventMode.value === 'existing' && selectedEventId.value) {
      body.event_id = selectedEventId.value
    } else if (eventMode.value === 'new') {
      body.new_event = {
        name: newEventName.value,
        description: newEventDescription.value || null,
        start_date: newEventStartDate.value!.toString(),
        end_date: newEventEndDate.value!.toString(),
      }
    }

    const response = await post<{ data: TaskCreateWithShiftsResponse }>({
      url: '/tasks/with-shifts',
      body,
    })

    toast.success(
      t(
        'duties.tasks.createView.success',
        { count: response.data.shifts_created },
        response.data.shifts_created,
      ),
    )
    reportManagerInvites(response.data.manager_invites)
    router.push({ name: 'task-detail', params: { eventId: response.data.task.id } })
  } catch (error) {
    const refused = refusedManagerEmails(error, sentEmails)
    if (refused.length > 0) {
      refusedEmails.value = refused
      // Back to the section with the chips, where the refused ones are marked.
      activeSection.value = 'event'
      toast.error(
        t(
          'duties.tasks.managers.createInvalidEmail',
          { emails: refused.join(', ') },
          refused.length,
        ),
      )
    } else {
      toastApiError(error)
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-6">
    <!-- Header -->
    <div class="space-y-2">
      <Button
        data-testid="btn-back"
        variant="ghost"
        size="sm"
        class="-ml-2 max-xl:hidden"
        @click="router.push({ name: 'tasks' })"
      >
        <ArrowLeft class="mr-1.5 h-4 w-4" />
        {{ t('common.actions.back') }}
      </Button>
      <h1 data-testid="page-heading" class="text-2xl sm:text-3xl font-bold">
        {{ t('duties.tasks.createView.title') }}
      </h1>
      <p class="text-muted-foreground">{{ t('duties.tasks.createView.subtitle') }}</p>
    </div>

    <Accordion v-model="activeSection" type="single" collapsible class="space-y-4">
      <!-- Section 1: Task Details -->
      <AccordionItem
        value="details"
        data-wizard-section="details"
        data-testid="section-task-details"
        class="rounded-lg border"
      >
        <AccordionTrigger class="px-4 hover:no-underline sm:px-6">
          <WizardSectionHeader
            :icon="CalendarPlus"
            :title="t('duties.tasks.createView.sections.details')"
            :description="t('duties.tasks.createView.sections.detailsDesc')"
          />
        </AccordionTrigger>
        <AccordionContent class="px-4 pb-6 sm:px-6">
          <div class="space-y-4">
            <div class="space-y-2">
              <Label for="task-name">{{ t('duties.tasks.fields.name') }} *</Label>
              <Input id="task-name" v-model="name" data-testid="input-task-name" />
            </div>
            <div class="space-y-2">
              <Label for="task-description">{{ t('duties.tasks.fields.description') }}</Label>
              <Textarea id="task-description" v-model="description" :rows="3" />
            </div>
            <div class="grid items-start gap-4 sm:grid-cols-2">
              <div class="space-y-2">
                <Label for="task-location">{{ t('duties.tasks.fields.location') }}</Label>
                <LocationPicker
                  v-model:location-id="locationId"
                  v-model:text="location"
                  :event-id="locationEventId"
                  :hide-no-event-hint="eventMode === 'new'"
                  input-id="task-location"
                />
              </div>
              <div class="space-y-2">
                <Label for="task-category">{{ t('duties.tasks.fields.category') }}</Label>
                <Input id="task-category" v-model="category" />
              </div>
            </div>
            <div class="flex justify-end pt-2">
              <Button :disabled="!isCurrentSectionValid" @click="goToNext">{{
                t('common.actions.next')
              }}</Button>
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>

      <!-- Section 2: Event -->
      <AccordionItem
        value="event"
        data-wizard-section="event"
        data-testid="section-event"
        class="rounded-lg border"
      >
        <AccordionTrigger class="px-4 hover:no-underline sm:px-6">
          <WizardSectionHeader
            :icon="Users"
            :title="t('duties.tasks.createView.sections.event')"
            :description="t('duties.tasks.createView.sections.eventDesc')"
          />
        </AccordionTrigger>
        <AccordionContent class="px-4 pb-6 sm:px-6">
          <!-- An organiser's task always goes into an event they run: nothing to choose -->
          <RadioGroup
            v-if="!isScopedManagerOnly"
            v-model="eventMode"
            class="space-y-3"
            :aria-label="t('duties.tasks.createView.sections.event')"
          >
            <div class="flex items-center gap-2">
              <RadioGroupItem value="none" id="eg-none" />
              <Label for="eg-none">{{ t('duties.tasks.createView.eventOption.none') }}</Label>
            </div>
            <div class="flex items-center gap-2">
              <RadioGroupItem value="existing" id="eg-existing" />
              <Label for="eg-existing">{{
                t('duties.tasks.createView.eventOption.existing')
              }}</Label>
            </div>
            <div class="flex items-center gap-2">
              <RadioGroupItem value="new" id="eg-new" />
              <Label for="eg-new">{{ t('duties.tasks.createView.eventOption.new') }}</Label>
            </div>
          </RadioGroup>

          <!-- Select existing event -->
          <div
            v-if="eventMode === 'existing'"
            class="space-y-2"
            :class="isScopedManagerOnly ? '' : 'mt-4'"
          >
            <Label for="task-event">{{ t('duties.tasks.createView.sections.event') }} *</Label>
            <Select v-model="selectedEventId">
              <SelectTrigger id="task-event" class="w-full sm:w-auto sm:min-w-64">
                <SelectValue :placeholder="t('duties.tasks.createView.eventOption.pick')" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="event in events" :key="event.id" :value="event.id">
                  {{ event.name }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <!-- Create new event -->
          <div v-if="eventMode === 'new'" class="mt-4 space-y-4 rounded-md border bg-card p-4">
            <div class="space-y-2">
              <Label for="new-event-name">{{ t('duties.events.fields.name') }} *</Label>
              <Input id="new-event-name" v-model="newEventName" />
            </div>
            <div class="space-y-2">
              <Label for="new-event-description">{{ t('duties.events.fields.description') }}</Label>
              <Input id="new-event-description" v-model="newEventDescription" />
            </div>
            <div class="grid grid-cols-2 gap-4 max-[379px]:grid-cols-1">
              <div class="space-y-2">
                <Label for="new-event-start">{{ t('duties.events.fields.startDate') }} *</Label>
                <DatePicker
                  id="new-event-start"
                  v-model="newEventStartDate"
                  :max-value="newEventEndDate"
                />
              </div>
              <div class="space-y-2">
                <Label for="new-event-end">{{ t('duties.events.fields.endDate') }} *</Label>
                <DatePicker
                  id="new-event-end"
                  v-model="newEventEndDate"
                  :min-value="newEventStartDate"
                  :highlight="newEventStartDate"
                />
              </div>
            </div>
          </div>
          <!--
            What only makes sense inside an event sits right under the choice of
            event, so it appears where the event was just picked rather than in
            the step before, which nobody goes back to.
          -->
          <!-- Who can book: only an existing event has teams to choose from -->
          <section
            v-if="locationEventId"
            class="mt-4 space-y-3 border-t pt-4"
            data-testid="section-who-can-book"
            aria-labelledby="who-can-book-heading"
          >
            <div class="space-y-0.5">
              <h3 id="who-can-book-heading" class="font-semibold">
                {{ t('teamLocks.picker.title') }}
              </h3>
              <p class="text-sm text-muted-foreground">{{ t('teamLocks.picker.subtitle') }}</p>
            </div>
            <TeamPicker v-model="teamId" :event-id="locationEventId" input-id="task-team" />
          </section>
          <!-- People in charge: members of the chosen event -->
          <section
            v-if="locationEventId"
            class="mt-4 space-y-3 border-t pt-4"
            data-testid="section-task-managers"
            aria-labelledby="task-managers-heading"
          >
            <div class="space-y-0.5">
              <h3 id="task-managers-heading" class="font-semibold">
                {{ t('duties.tasks.managers.title') }}
              </h3>
              <p class="text-sm text-muted-foreground">
                {{ t('duties.tasks.managers.createHint') }}
              </p>
            </div>
            <EventMemberPicker
              :members="eventMembers"
              :unavailable="pickedManagerIds"
              :label="t('duties.tasks.managers.add')"
              :placeholder="t('duties.tasks.managers.searchPlaceholder')"
              input-id="task-create-manager"
              :action-hint="t('teams.roster.enterToAdd')"
              testid="task-create-manager"
              allow-email
              phone-sheet
              :sheet-title="t('duties.tasks.managers.pickerTitle')"
              :sheet-context="t('duties.tasks.managers.pickerContextNew')"
              @pick="addManager"
              @invite="addManagerEmail"
            />
            <!-- The chips' remove buttons reach 44px past their small circle
                 (an `after:` hit area), so the chips get room around them. -->
            <ul v-if="managers.length || managerEmails.length" class="flex flex-wrap gap-2.5">
              <li v-for="m in managers" :key="m.user_id">
                <Badge
                  variant="secondary"
                  class="gap-1 overflow-visible py-1 pr-1 pl-2.5 text-sm"
                  :data-testid="`task-create-manager-chip-${m.user_id}`"
                >
                  <span class="max-w-48 truncate">{{ m.name || m.email || '?' }}</span>
                  <button
                    type="button"
                    class="relative rounded-full p-0.5 after:absolute after:-inset-[13px] hover:bg-muted-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    :aria-label="
                      t('duties.events.members.remove', { name: m.name || m.email || '?' })
                    "
                    @click="removeManager(m.user_id)"
                  >
                    <X class="h-3.5 w-3.5" />
                  </button>
                </Badge>
              </li>
              <!-- Invited, not picked: they are in charge once they accept. -->
              <li v-for="email in managerEmails" :key="email" class="max-w-full min-w-0">
                <Badge
                  variant="outline"
                  class="max-w-full gap-1.5 overflow-visible border-transparent py-1 pr-1 pl-2.5 text-sm"
                  :class="
                    refusedEmails.includes(email)
                      ? 'bg-destructive/10 text-destructive'
                      : 'bg-warning/10 text-warning'
                  "
                  :data-testid="`task-create-manager-email-${email}`"
                  :data-refused="refusedEmails.includes(email) || undefined"
                >
                  <Mail class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span class="min-w-0 truncate">
                    {{ t('duties.tasks.managers.createInvitedChip', { email }) }}
                  </span>
                  <button
                    type="button"
                    class="focus-visible:ring-ring relative shrink-0 rounded-full p-0.5 after:absolute after:-inset-[13px] hover:bg-current/15 focus-visible:ring-2 focus-visible:outline-none"
                    :aria-label="t('duties.tasks.managers.createInvitedRemove', { email })"
                    @click="removeManagerEmail(email)"
                  >
                    <X class="h-3.5 w-3.5" />
                  </button>
                </Badge>
              </li>
            </ul>
          </section>
          <!-- Vouchers: only meaningful inside an event. The fields bring their own group heading. -->
          <section
            v-if="eventMode !== 'none'"
            class="mt-4 border-t pt-4"
            data-testid="section-task-vouchers"
          >
            <TaskVoucherSettingsFields
              v-model:vouchers-per-shift="vouchersPerShift"
              v-model:is-point="isVoucherPoint"
              id-prefix="task-create-vouchers"
              compact
            />
          </section>
          <div class="mt-4 flex justify-end">
            <Button :disabled="!isCurrentSectionValid" @click="goToNext">{{
              t('common.actions.next')
            }}</Button>
          </div>
        </AccordionContent>
      </AccordionItem>

      <!-- Section 3: Task Dates -->
      <AccordionItem
        value="dates"
        data-wizard-section="dates"
        data-testid="section-task-dates"
        class="rounded-lg border"
      >
        <AccordionTrigger class="px-4 hover:no-underline sm:px-6">
          <WizardSectionHeader
            :icon="CalendarDays"
            :title="t('duties.tasks.createView.sections.dates')"
            :description="t('duties.tasks.createView.sections.datesDesc')"
          />
        </AccordionTrigger>
        <AccordionContent class="px-4 pb-6 sm:px-6">
          <div class="space-y-4">
            <!-- Event date constraint hint -->
            <p v-if="hasEventDateConstraint" class="text-sm text-muted-foreground">
              {{
                t('duties.tasks.createView.groupDateHint', {
                  start: formatDateLabel(eventMinDate!.toString()),
                  end: formatDateLabel(eventMaxDate!.toString()),
                })
              }}
            </p>

            <!-- Date mode selection -->
            <RadioGroup
              v-model="dateMode"
              data-testid="input-task-date-mode"
              class="flex flex-wrap gap-x-4 gap-y-3"
              :aria-label="t('duties.tasks.createView.sections.dates')"
            >
              <div class="flex items-center gap-2">
                <RadioGroupItem value="single" id="dm-single" />
                <Label for="dm-single">{{ t('duties.tasks.createView.dateMode.single') }}</Label>
              </div>
              <div class="flex items-center gap-2">
                <RadioGroupItem value="range" id="dm-range" />
                <Label for="dm-range">{{ t('duties.tasks.createView.dateMode.range') }}</Label>
              </div>
              <div class="flex items-center gap-2">
                <RadioGroupItem value="specific" id="dm-specific" />
                <Label for="dm-specific">{{
                  t('duties.tasks.createView.dateMode.specific')
                }}</Label>
              </div>
            </RadioGroup>

            <!-- Single date -->
            <div v-if="dateMode === 'single'" class="space-y-2">
              <Label for="task-date">{{ t('duties.shifts.fields.date') }} *</Label>
              <DatePicker
                id="task-date"
                v-model="singleDate"
                :min-value="eventMinDate"
                :max-value="eventMaxDate"
              />
            </div>

            <!-- Date range -->
            <div v-if="dateMode === 'range'" class="grid grid-cols-2 gap-4 max-[379px]:grid-cols-1">
              <div class="space-y-2">
                <Label for="task-start-date">{{ t('duties.tasks.fields.startDate') }} *</Label>
                <DatePicker
                  id="task-start-date"
                  v-model="rangeStartDate"
                  :min-value="eventMinDate"
                  :max-value="rangeEndDate ?? eventMaxDate"
                />
              </div>
              <div class="space-y-2">
                <Label for="task-end-date">{{ t('duties.tasks.fields.endDate') }} *</Label>
                <DatePicker
                  id="task-end-date"
                  v-model="rangeEndDate"
                  :min-value="rangeStartDate ?? eventMinDate"
                  :max-value="eventMaxDate"
                  :highlight="rangeStartDate"
                />
              </div>
            </div>

            <!-- Specific dates -->
            <div v-if="dateMode === 'specific'" class="space-y-3">
              <div class="flex items-end gap-3">
                <div class="flex-1 space-y-2">
                  <Label for="task-add-date">{{ t('duties.shifts.fields.date') }}</Label>
                  <DatePicker
                    id="task-add-date"
                    v-model="specificDatePicker"
                    :min-value="eventMinDate"
                    :max-value="eventMaxDate"
                  />
                </div>
                <Button :disabled="!specificDatePicker" @click="addSpecificDate">
                  <Plus class="mr-1.5 h-4 w-4" />
                  {{ t('duties.tasks.createView.addDate') }}
                </Button>
              </div>
              <div
                v-if="specificDates.length === 0"
                class="py-4 text-center text-sm text-muted-foreground"
              >
                {{ t('duties.tasks.createView.noDatesSelected') }}
              </div>
              <div v-else class="flex flex-wrap gap-2">
                <Badge
                  v-for="(date, index) in specificDates"
                  :key="date.toString()"
                  variant="secondary"
                  class="gap-1 py-1.5 pl-3 pr-1.5"
                >
                  {{ formatDateLabel(date.toString()) }}
                  <button
                    class="ml-1 rounded-full p-0.5 hover:bg-muted"
                    :aria-label="
                      t('duties.tasks.createView.removeDate', {
                        date: formatDateLabel(date.toString()),
                      })
                    "
                    @click="removeSpecificDate(index)"
                  >
                    <X class="h-3 w-3" />
                  </button>
                </Badge>
              </div>
            </div>

            <div class="flex justify-end pt-2">
              <Button :disabled="!isCurrentSectionValid" @click="goToNext">{{
                t('common.actions.next')
              }}</Button>
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>

      <!-- Section 4: Schedule & Shifts -->
      <AccordionItem
        value="schedule"
        data-wizard-section="schedule"
        data-testid="section-schedule"
        class="rounded-lg border"
      >
        <AccordionTrigger class="px-4 hover:no-underline sm:px-6">
          <WizardSectionHeader
            :icon="Clock"
            :title="t('duties.tasks.createView.sections.schedule')"
            :description="t('duties.tasks.createView.sections.scheduleDesc')"
          />
        </AccordionTrigger>
        <AccordionContent class="px-4 pb-6 sm:px-6">
          <div class="space-y-6">
            <ScheduleConfigForm
              v-model:default-start-time="defaultStartTime"
              v-model:default-end-time="defaultEndTime"
              v-model:shift-duration-minutes="shiftDurationMinutes"
              v-model:people-per-shift="peoplePerShift"
              v-model:remainder-mode="remainderMode"
              v-model:overrides="overrides"
              :has-remainder="hasRemainder"
              :available-dates="availableDates"
              :show-overrides="dateMode !== 'single'"
              :event-start-time="selectedEvent?.default_start_time ?? null"
              :event-end-time="selectedEvent?.default_end_time ?? null"
            />

            <div class="flex justify-end pt-2">
              <Button :disabled="!isCurrentSectionValid" @click="goToNext">{{
                t('common.actions.next')
              }}</Button>
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>

      <!-- Section 5: Preview -->
      <AccordionItem
        value="preview"
        data-wizard-section="preview"
        data-testid="section-preview"
        class="rounded-lg border"
      >
        <AccordionTrigger class="px-4 hover:no-underline sm:px-6">
          <WizardSectionHeader
            :icon="CalendarPlus"
            :title="t('duties.tasks.createView.sections.preview')"
            :description="t('duties.tasks.createView.sections.previewDesc')"
          >
            <Badge
              v-if="totalShifts > 0"
              variant="secondary"
              class="self-start sm:ml-auto sm:self-center"
            >
              {{ previewSummary }}
            </Badge>
          </WizardSectionHeader>
        </AccordionTrigger>
        <AccordionContent class="px-4 pb-6 sm:px-6">
          <div
            v-if="totalShifts === 0"
            data-testid="preview-summary"
            class="py-8 text-center text-muted-foreground"
          >
            {{ t('duties.tasks.createView.preview.noShifts') }}
          </div>
          <div v-else class="space-y-4">
            <p data-testid="preview-summary" class="text-sm font-medium text-muted-foreground">
              {{ previewSummary }}
            </p>
            <p class="text-sm text-muted-foreground">
              {{ t('duties.tasks.createView.preview.clickToExclude') }}
            </p>
            <ShiftPreviewGrid
              :shifts-by-date="shiftsByDate"
              :is-shift-excluded="isShiftExcluded"
              @toggle-exclusion="toggleShiftExclusion"
            />
          </div>
          <div class="mt-4 flex justify-end gap-3 max-[359px]:flex-col-reverse">
            <Button
              data-testid="btn-cancel"
              variant="outline"
              @click="router.push({ name: 'tasks' })"
            >
              {{ t('common.actions.cancel') }}
            </Button>
            <Button
              data-testid="btn-submit"
              :disabled="!isValid || submitting"
              @click="handleSubmit"
            >
              <CalendarPlus class="mr-2 h-4 w-4" />
              {{ submitting ? t('common.states.saving') : t('duties.tasks.createView.submit') }}
            </Button>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  </div>
</template>
