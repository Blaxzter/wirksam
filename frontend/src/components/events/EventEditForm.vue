<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'

import type { DateValue } from '@internationalized/date'
import { parseDate } from '@internationalized/date'
import { Archive, CalendarClock, FilePen, MoveRight, Send } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useDialog } from '@/composables/useDialog'

import Button from '@/components/ui/button/Button.vue'
import type { MarkerVariant } from '@/components/ui/calendar'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DatePicker } from '@/components/ui/date-picker'
import Input from '@/components/ui/input/Input.vue'
import Label from '@/components/ui/label/Label.vue'
import Textarea from '@/components/ui/textarea/Textarea.vue'
import { TimePicker } from '@/components/ui/time-picker'

import EventOptionCards from '@/components/events/EventOptionCards.vue'
import EventTimezonePicker from '@/components/events/EventTimezonePicker.vue'
import EventVisibilityPicker from '@/components/events/EventVisibilityPicker.vue'

import type { EventRead, TaskRead } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import type { EventVisibility } from '@/lib/event-roles'
import { formatDate } from '@/lib/format'
import { timeZoneLabel } from '@/lib/timezones'

const props = defineProps<{
  event: EventRead
  eventId: string
  tasks: TaskRead[]
}>()

const emit = defineEmits<{
  updated: [event: EventRead]
  /** Everything in the event moved to other days, so `tasks` is out of date. */
  moved: []
}>()

const { t } = useI18n()
const { get, patch, post } = useAuthenticatedClient()
const { confirm } = useDialog()

// ── Edit form state ──
const name = ref('')
const description = ref('')
const startDate = ref<DateValue>()
const endDate = ref<DateValue>()
const startTime = ref('')
const endTime = ref('')
const timezone = ref(props.event.timezone)
const status = ref(props.event.status ?? 'draft')
const visibility = ref<EventVisibility>('private')
const saving = ref(false)
const nameInput = ref<InstanceType<typeof Input> | null>(null)
/** Save was pressed with something missing: from then on it is said at the field. */
const attempted = ref(false)

function resetDates(event: EventRead) {
  startDate.value = parseDate(event.start_date)
  endDate.value = parseDate(event.end_date)
}

/** Puts the form back to what is saved. */
function reset(event: EventRead) {
  name.value = event.name
  description.value = event.description ?? ''
  resetDates(event)
  startTime.value = event.default_start_time?.slice(0, 5) ?? ''
  endTime.value = event.default_end_time?.slice(0, 5) ?? ''
  timezone.value = event.timezone
  status.value = event.status ?? 'draft'
  visibility.value = event.visibility ?? 'private'
  attempted.value = false
}
reset(props.event)

// Moving the whole event changes its dates from outside the form. Only those
// follow: a name typed but not saved yet stays.
watch(
  () => [props.event.start_date, props.event.end_date],
  () => resetDates(props.event),
)

const dirty = computed(() => {
  const saved = props.event
  return (
    name.value.trim() !== saved.name.trim() ||
    description.value.trim() !== (saved.description ?? '').trim() ||
    startDate.value?.toString() !== saved.start_date ||
    endDate.value?.toString() !== saved.end_date ||
    startTime.value !== (saved.default_start_time?.slice(0, 5) ?? '') ||
    endTime.value !== (saved.default_end_time?.slice(0, 5) ?? '') ||
    timezone.value !== saved.timezone ||
    status.value !== (saved.status ?? 'draft') ||
    visibility.value !== (saved.visibility ?? 'private')
  )
})
defineExpose({ dirty })

const nameMissing = computed(() => attempted.value && !name.value.trim())
const datesError = computed<string | null>(() => {
  if (!startDate.value || !endDate.value) return null
  return endDate.value.compare(startDate.value) < 0
    ? t('duties.events.fields.endBeforeStart')
    : null
})

const statusOptions = computed(() => [
  {
    value: 'draft' as const,
    label: t('duties.events.statuses.draft'),
    hint: t('duties.events.statusHints.draft'),
    icon: FilePen,
  },
  {
    value: 'published' as const,
    label: t('duties.events.statuses.published'),
    hint: t('duties.events.statusHints.published'),
    icon: Send,
  },
  {
    value: 'archived' as const,
    label: t('duties.events.statuses.archived'),
    hint: t('duties.events.statusHints.archived'),
    icon: Archive,
  },
])

// An end before the start runs into the next morning (18:00–02:00, #85); only
// a window that starts where it ends is refused. One time alone is no window.
const defaultTimesError = computed<string | null>(() => {
  if (!startTime.value !== !endTime.value) {
    return attempted.value ? t('duties.events.fields.defaultTimesPartial') : null
  }
  if (!startTime.value) return null
  if (endTime.value === startTime.value) {
    return t('duties.events.fields.defaultTimesInvalid')
  }
  return null
})

// Task date bounds for constraining pickers
const earliestTaskDate = ref<DateValue>()
const latestTaskDate = ref<DateValue>()
const hasTasks = computed(() => !!earliestTaskDate.value)

function toLocalIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Markers: task start dates (green), end dates (red), other task days (default dot), today (blue)
const eventMarkers = computed(() => {
  const markers = new Map<string, MarkerVariant>()
  const todayIso = toLocalIso(new Date())
  for (const ev of props.tasks) {
    const isSingleDay = ev.start_date === ev.end_date
    // Fill range with default dots
    const start = new Date(ev.start_date + 'T00:00:00')
    const end = new Date(ev.end_date + 'T00:00:00')
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      if (!markers.has(toLocalIso(d))) markers.set(toLocalIso(d), 'default')
    }
    // Multi-day tasks get colored start/end dots
    if (!isSingleDay) {
      markers.set(ev.start_date, 'start')
      markers.set(ev.end_date, 'end')
    }
  }
  if (!markers.has(todayIso)) markers.set(todayIso, 'today')
  return markers
})

// ── Shift dates state ──
const shiftTargetDate = ref<DateValue>()
const shifting = ref(false)

const shiftDays = computed(() =>
  shiftTargetDate.value ? shiftTargetDate.value.compare(parseDate(props.event.start_date)) : 0,
)

/** What the move comes to in words: the new first and last day, and how far. */
const shiftFacts = computed(() => {
  const days = Math.abs(shiftDays.value)
  return {
    from: formatDate(parseDate(props.event.start_date).add({ days: shiftDays.value }).toString()),
    to: formatDate(parseDate(props.event.end_date).add({ days: shiftDays.value }).toString()),
    move: t(
      shiftDays.value > 0 ? 'duties.events.detail.shiftLater' : 'duties.events.detail.shiftEarlier',
      { days },
      days,
    ),
  }
})

async function loadTaskDateBounds() {
  try {
    const res = await get<{ data: { earliest_start: string | null; latest_end: string | null } }>({
      url: `/events/${props.eventId}/task-date-bounds`,
    })
    earliestTaskDate.value = res.data.earliest_start
      ? parseDate(res.data.earliest_start)
      : undefined
    latestTaskDate.value = res.data.latest_end ? parseDate(res.data.latest_end) : undefined
  } catch {
    // Non-critical
  }
}

async function handleSubmit() {
  if (saving.value) return
  attempted.value = true
  if (!name.value.trim()) {
    await nextTick()
    ;(nameInput.value?.$el as HTMLElement | undefined)?.focus()
    return
  }
  if (!startDate.value || !endDate.value) return
  if (datesError.value || defaultTimesError.value) return
  saving.value = true
  try {
    const res = await patch<{ data: EventRead }>({
      url: `/events/${props.eventId}`,
      body: {
        name: name.value.trim(),
        description: description.value.trim() || null,
        start_date: startDate.value.toString(),
        end_date: endDate.value.toString(),
        timezone: timezone.value,
        status: status.value,
        visibility: visibility.value,
        default_start_time: startTime.value ? `${startTime.value}:00` : null,
        default_end_time: endTime.value ? `${endTime.value}:00` : null,
      },
    })
    reset(res.data)
    emit('updated', res.data)
    toast.success(t('duties.events.detail.updated'))
  } catch (error) {
    toastApiError(error)
  } finally {
    saving.value = false
  }
}

async function handleShiftDates() {
  if (!shiftTargetDate.value || shiftDays.value === 0 || shifting.value) return
  const { from, to, move } = shiftFacts.value
  const confirmed = await confirm({
    title: t('duties.events.detail.shiftConfirm.title', { name: props.event.name, from, to }),
    text: t(
      'duties.events.detail.shiftConfirm.text',
      { count: props.tasks.length, move },
      props.tasks.length,
    ),
    confirmText: t('duties.events.detail.shiftApply'),
  })
  if (!confirmed) return
  shifting.value = true
  try {
    const res = await post<{ data: EventRead }>({
      url: `/events/${props.eventId}/shift-dates`,
      body: { new_start_date: shiftTargetDate.value.toString() },
    })
    emit('updated', res.data)
    emit('moved')
    shiftTargetDate.value = undefined
    toast.success(t('duties.events.detail.shiftSuccess'))
    void loadTaskDateBounds()
  } catch (error) {
    toastApiError(error)
  } finally {
    shifting.value = false
  }
}

onMounted(loadTaskDateBounds)
</script>

<template>
  <!-- Edit event details -->
  <Card>
    <CardHeader>
      <CardTitle as="h2">{{ t('duties.events.edit') }}</CardTitle>
      <CardDescription>{{ t('duties.events.detail.editDescription') }}</CardDescription>
    </CardHeader>
    <CardContent>
      <form class="space-y-4" @submit.prevent="handleSubmit">
        <div class="space-y-2">
          <Label for="event-name">{{ t('duties.events.fields.name') }}</Label>
          <!-- Room above for the pinned tab row, when the empty field is scrolled to. -->
          <Input
            id="event-name"
            ref="nameInput"
            v-model="name"
            class="scroll-mt-24"
            aria-required="true"
            :aria-invalid="nameMissing || undefined"
            :aria-describedby="nameMissing ? 'event-name-error' : undefined"
          />
          <p v-if="nameMissing" id="event-name-error" class="text-sm text-destructive" role="alert">
            {{ t('duties.events.fields.nameRequired') }}
          </p>
        </div>
        <div class="space-y-2">
          <Label for="event-description">{{ t('duties.events.fields.description') }}</Label>
          <Textarea
            id="event-description"
            v-model="description"
            rows="3"
            aria-describedby="event-description-hint"
          />
          <p id="event-description-hint" class="text-xs text-muted-foreground">
            {{ t('duties.events.fields.descriptionFormatting') }}
          </p>
        </div>
        <div class="space-y-2">
          <Label id="event-status-label">{{ t('duties.events.fields.status') }}</Label>
          <EventOptionCards
            v-model="status"
            role="group"
            aria-labelledby="event-status-label"
            :options="statusOptions"
            testid-prefix="btn-event-status-"
          />
        </div>
        <div class="space-y-2">
          <Label id="event-visibility-label">{{ t('duties.events.fields.visibility') }}</Label>
          <EventVisibilityPicker
            v-model="visibility"
            role="group"
            aria-labelledby="event-visibility-label"
          />
          <p
            v-if="visibility === 'public' && status !== 'published'"
            class="text-xs font-medium text-amber-700 dark:text-amber-400"
            data-testid="public-unpublished-note"
          >
            {{ t('duties.events.detail.publicNotPublished') }}
          </p>
        </div>
        <div class="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2">
          <div class="space-y-1.5">
            <Label for="event-start-date">{{ t('duties.events.fields.startDate') }}</Label>
            <!-- Every task has to stay inside: the event starts no later than
                 the first of them and ends no earlier than the last. -->
            <DatePicker
              id="event-start-date"
              v-model="startDate"
              :aria-describedby="earliestTaskDate ? 'event-start-date-hint' : undefined"
              :max-value="earliestTaskDate"
              :markers="eventMarkers"
              :placeholder="t('duties.events.pickDate')"
            />
            <p
              v-if="earliestTaskDate"
              id="event-start-date-hint"
              class="text-xs text-muted-foreground"
            >
              {{
                t('duties.events.detail.earliestTask', {
                  date: formatDate(earliestTaskDate.toString()),
                })
              }}
            </p>
          </div>
          <div class="space-y-1.5">
            <Label for="event-end-date">{{ t('duties.events.fields.endDate') }}</Label>
            <DatePicker
              id="event-end-date"
              v-model="endDate"
              :aria-describedby="
                [latestTaskDate && 'event-end-date-hint', datesError && 'event-end-date-error']
                  .filter(Boolean)
                  .join(' ') || undefined
              "
              :aria-invalid="!!datesError || undefined"
              :min-value="latestTaskDate"
              :markers="eventMarkers"
              :placeholder="t('duties.events.pickDate')"
            />
            <p v-if="datesError" id="event-end-date-error" class="text-sm text-destructive">
              {{ datesError }}
            </p>
            <p v-if="latestTaskDate" id="event-end-date-hint" class="text-xs text-muted-foreground">
              {{
                t('duties.events.detail.latestTask', {
                  date: formatDate(latestTaskDate.toString()),
                })
              }}
            </p>
          </div>
        </div>
        <div v-if="hasTasks" class="space-y-1.5">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span class="flex items-center gap-1.5">
              <span class="size-2 rounded-full bg-green-500" />
              {{ t('duties.events.detail.legend.eventStart') }}
            </span>
            <span class="flex items-center gap-1.5">
              <span class="size-2 rounded-full bg-red-500" />
              {{ t('duties.events.detail.legend.eventEnd') }}
            </span>
            <span class="flex items-center gap-1.5">
              <span class="size-2 rounded-full bg-primary" />
              {{ t('duties.events.detail.legend.eventDay') }}
            </span>
            <span class="flex items-center gap-1.5">
              <span class="size-2 rounded-full bg-blue-500" />
              {{ t('duties.events.detail.legend.today') }}
            </span>
          </div>
          <p class="text-xs text-muted-foreground">
            {{ t('duties.events.detail.dateConstraintHint') }}
          </p>
        </div>
        <div class="space-y-2">
          <Label for="event-timezone">{{ t('duties.events.timezone.label') }}</Label>
          <EventTimezonePicker v-model="timezone" input-id="event-timezone" />
          <p
            v-if="timezone !== event.timezone"
            class="text-xs font-medium text-amber-700 dark:text-amber-400"
            data-testid="timezone-change-note"
          >
            {{ t('duties.events.timezone.changeNote', { zone: timeZoneLabel(timezone) }) }}
          </p>
          <p v-else class="text-xs text-muted-foreground">
            {{ t('duties.events.timezone.hint') }}
          </p>
        </div>
        <div class="space-y-2">
          <span id="event-default-times-label" class="block text-sm leading-none font-medium">
            {{ t('duties.events.fields.defaultTimes') }}
          </span>
          <div
            class="grid grid-cols-2 gap-4"
            role="group"
            aria-labelledby="event-default-times-label"
            aria-describedby="event-default-times-hint"
          >
            <div class="space-y-1">
              <Label for="event-start-time" class="text-muted-foreground text-xs">
                {{ t('duties.events.fields.startTime') }}
              </Label>
              <TimePicker
                id="event-start-time"
                v-model="startTime"
                class="w-full"
                :aria-invalid="!!defaultTimesError || undefined"
                :aria-describedby="defaultTimesError ? 'event-default-times-error' : undefined"
                :placeholder="t('duties.events.fields.timeOptional')"
              />
            </div>
            <div class="space-y-1">
              <Label for="event-end-time" class="text-muted-foreground text-xs">
                {{ t('duties.events.fields.endTime') }}
              </Label>
              <TimePicker
                id="event-end-time"
                v-model="endTime"
                class="w-full"
                :aria-invalid="!!defaultTimesError || undefined"
                :aria-describedby="defaultTimesError ? 'event-default-times-error' : undefined"
                :placeholder="t('duties.events.fields.timeOptional')"
              />
            </div>
          </div>
          <p
            v-if="defaultTimesError"
            id="event-default-times-error"
            class="text-sm text-destructive"
            role="alert"
          >
            {{ defaultTimesError }}
          </p>
          <p id="event-default-times-hint" class="text-muted-foreground text-xs">
            {{ t('duties.events.fields.defaultTimesHint') }}
          </p>
        </div>
        <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            class="aria-disabled:opacity-50"
            :aria-disabled="!dirty || saving || undefined"
            data-testid="btn-discard-event"
            @click="!saving && reset(event)"
          >
            {{ t('duties.events.detail.discard') }}
          </Button>
          <Button
            type="submit"
            class="aria-disabled:opacity-50"
            :aria-disabled="saving || undefined"
            data-testid="btn-save-event"
          >
            {{ saving ? t('common.states.saving') : t('common.actions.save') }}
          </Button>
        </div>
      </form>
    </CardContent>
  </Card>

  <!-- Shift dates -->
  <Card v-if="hasTasks">
    <CardHeader>
      <CardTitle as="h2" class="flex items-center gap-2">
        <CalendarClock class="size-5 shrink-0" />
        {{ t('duties.events.detail.shiftDates') }}
      </CardTitle>
      <CardDescription>{{ t('duties.events.detail.shiftDescription') }}</CardDescription>
    </CardHeader>
    <CardContent>
      <div class="space-y-4">
        <div class="space-y-1.5">
          <Label for="event-shift-date">{{ t('duties.events.detail.shiftNewStart') }}</Label>
          <DatePicker
            id="event-shift-date"
            v-model="shiftTargetDate"
            :placeholder="t('duties.events.pickDate')"
            :highlight="startDate"
            :markers="eventMarkers"
          />
        </div>
        <p v-if="shiftDays !== 0" class="text-sm text-muted-foreground" data-testid="shift-preview">
          {{ t('duties.events.detail.shiftPreview', shiftFacts) }}
        </p>
        <div class="flex justify-end">
          <Button
            class="aria-disabled:opacity-50"
            :aria-disabled="shifting || shiftDays === 0 || undefined"
            data-testid="btn-shift-dates"
            @click="handleShiftDates"
          >
            <MoveRight />
            {{ t('duties.events.detail.shiftApply') }}
          </Button>
        </div>
      </div>
    </CardContent>
  </Card>
</template>
