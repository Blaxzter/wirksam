<script setup lang="ts">
import { computed, nextTick, useId, watch } from 'vue'

import { CircleAlert, Plus, Trash2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'
import type { RemainderMode } from '@/composables/useShiftPreview'

import Button from '@/components/ui/button/Button.vue'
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
import Separator from '@/components/ui/separator/Separator.vue'
import { TimePicker } from '@/components/ui/time-picker'

import { clockMinutes, endsAfterStart, isPeopleCount } from '@/lib/schedule'
import { durationOptions } from '@/lib/shift-durations'

const props = defineProps<{
  hasRemainder: boolean
  availableDates: string[]
  showOverrides?: boolean
  // HH:MM:SS — when both set, a soft reminder appears if the configured task
  // schedule falls outside the event's default window.
  eventStartTime?: string | null
  eventEndTime?: string | null
}>()

const defaultStartTime = defineModel<string>('defaultStartTime', { required: true })
const defaultEndTime = defineModel<string>('defaultEndTime', { required: true })
const shiftDurationMinutes = defineModel<number>('shiftDurationMinutes', { required: true })
const peoplePerShift = defineModel<number>('peoplePerShift', { required: true })
const remainderMode = defineModel<RemainderMode>('remainderMode', { required: true })
const overrides = defineModel<Array<{ date: string; startTime: string; endTime: string }>>(
  'overrides',
  { required: true },
)

const { t } = useI18n()
const { formatDateLabel } = useFormatters()
/** Ties each label and message to its field; the page may hold other forms. */
const uid = useId()

// A length set elsewhere, say 5 hours, is offered too, or the box stays empty.
const durations = computed(() => durationOptions(shiftDurationMinutes.value))

const addOverride = () => {
  overrides.value.push({
    date: '',
    startTime: defaultStartTime.value,
    endTime: defaultEndTime.value,
  })
}

const removeOverride = async (index: number) => {
  overrides.value.splice(index, 1)
  // The bin went with its row.
  await nextTick()
  document.getElementById(`${uid}-add-exception`)?.focus()
}

watch(
  () => props.hasRemainder,
  (val) => {
    if (!val) remainderMode.value = 'drop'
  },
)

const DAY_MINUTES = 24 * 60

// An event window whose end is at or before its start runs into the next
// morning (18:00–02:00, #85). A task's own window cannot: the shift generator
// and the backend refuse it, so it is compared as written and flagged below.
function span(startHhmm: string, endHhmm: string): [number, number] | null {
  const start = clockMinutes(startHhmm)
  let end = clockMinutes(endHhmm)
  if (start === null || end === null) return null
  if (end <= start) end += DAY_MINUTES
  return [start, end]
}

const eventWindow = computed(() => {
  if (!props.eventStartTime || !props.eventEndTime) return null
  const s = span(props.eventStartTime.slice(0, 5), props.eventEndTime.slice(0, 5))
  if (!s) return null
  return {
    start: s[0],
    end: s[1],
    label: `${props.eventStartTime.slice(0, 5)}–${props.eventEndTime.slice(0, 5)}`,
  }
})

/** The task's window ends at or before it starts: not possible for a task. */
const taskEndsBeforeStart = computed(() => {
  const start = clockMinutes(defaultStartTime.value)
  const end = clockMinutes(defaultEndTime.value)
  return start !== null && end !== null && end <= start
})

/** Longer than the day's window, so the plan would hold no shift at all. */
const noShiftFits = computed(() => {
  const start = clockMinutes(defaultStartTime.value)
  const end = clockMinutes(defaultEndTime.value)
  if (start === null || end === null || end <= start) return false
  return shiftDurationMinutes.value > end - start && remainderMode.value !== 'short'
})

const peopleInvalid = computed(() => !isPeopleCount(peoplePerShift.value))

/** An exception's times are both there, but the wrong way round. */
const exceptionReversed = (o: { startTime: string; endTime: string }) =>
  !!o.startTime && !!o.endTime && !endsAfterStart(o.startTime, o.endTime)

const outsideEventWindow = computed(() => {
  const w = eventWindow.value
  if (!w || taskEndsBeforeStart.value) return false
  const start = clockMinutes(defaultStartTime.value)
  const end = clockMinutes(defaultEndTime.value)
  if (start === null || end === null) return false
  const task: [number, number] = [start, end]
  // Inside if it fits the window that day, or (the small hours) the one of the
  // evening before.
  return ![0, DAY_MINUTES, -DAY_MINUTES].some(
    (shift) => task[0] + shift >= w.start && task[1] + shift <= w.end,
  )
})
</script>

<template>
  <div class="grid grid-cols-2 gap-4" data-testid="input-daily-window">
    <div class="space-y-2" data-testid="input-default-start-time">
      <Label :for="`${uid}-start`">
        {{ t('duties.tasks.createView.schedule.defaultStartTime') }}
      </Label>
      <TimePicker :id="`${uid}-start`" v-model="defaultStartTime" />
    </div>
    <div class="space-y-2">
      <Label :for="`${uid}-end`">
        {{ t('duties.tasks.createView.schedule.defaultEndTime') }}
      </Label>
      <TimePicker
        :id="`${uid}-end`"
        v-model="defaultEndTime"
        :aria-invalid="taskEndsBeforeStart || undefined"
        :aria-describedby="taskEndsBeforeStart ? `${uid}-end-error` : undefined"
      />
    </div>
  </div>
  <p
    v-if="taskEndsBeforeStart"
    :id="`${uid}-end-error`"
    class="text-destructive -mt-2 flex items-start gap-1.5 text-xs"
    data-testid="task-window-ends-before-start"
  >
    <CircleAlert class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
    <span>{{ t('duties.tasks.createView.schedule.endBeforeStart') }}</span>
  </p>
  <p
    v-else-if="outsideEventWindow && eventWindow"
    class="text-muted-foreground -mt-2 flex items-start gap-1.5 text-xs"
    data-testid="task-outside-event-window"
  >
    <CircleAlert class="text-amber-500 mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
    <span>{{
      t('duties.tasks.createView.schedule.outsideEventWindow', { range: eventWindow.label })
    }}</span>
  </p>
  <div class="grid grid-cols-2 gap-4">
    <div class="space-y-2" data-testid="input-shift-duration">
      <Label :for="`${uid}-duration`">
        {{ t('duties.tasks.createView.schedule.slotDuration') }}
      </Label>
      <Select v-model="shiftDurationMinutes">
        <SelectTrigger
          :id="`${uid}-duration`"
          :aria-invalid="noShiftFits || undefined"
          :aria-describedby="noShiftFits ? `${uid}-duration-error` : undefined"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="d in durations" :key="d" :value="d">
            {{ t('duties.tasks.createView.schedule.minutes', { n: d }) }}
          </SelectItem>
        </SelectContent>
      </Select>
      <p
        v-if="noShiftFits"
        :id="`${uid}-duration-error`"
        class="text-destructive text-xs"
        data-testid="task-no-shift-fits"
      >
        {{ t('duties.tasks.createView.schedule.noShiftFits') }}
      </p>
    </div>
    <div class="space-y-2" data-testid="input-people-per-shift">
      <Label :for="`${uid}-people`">
        {{ t('duties.tasks.createView.schedule.peoplePerShift') }}
      </Label>
      <Input
        :id="`${uid}-people`"
        v-model.number="peoplePerShift"
        type="number"
        inputmode="numeric"
        min="1"
        step="1"
        :aria-invalid="peopleInvalid || undefined"
        :aria-describedby="peopleInvalid ? `${uid}-people-error` : undefined"
      />
      <p
        v-if="peopleInvalid"
        :id="`${uid}-people-error`"
        class="text-destructive text-xs"
        data-testid="people-per-shift-error"
      >
        {{ t('common.validation.numberMin', { min: 1 }) }}
      </p>
    </div>
  </div>
  <p class="text-muted-foreground -mt-2 text-sm">
    {{ t('duties.tasks.createView.schedule.breaksHint') }}
  </p>

  <!-- Remainder handling -->
  <Transition
    enter-active-class="grid transition-[grid-template-rows,opacity] duration-300 ease-out"
    enter-from-class="grid-rows-[0fr] opacity-0"
    enter-to-class="grid-rows-[1fr] opacity-100"
    leave-active-class="grid transition-[grid-template-rows,opacity] duration-200 ease-in"
    leave-from-class="grid-rows-[1fr] opacity-100"
    leave-to-class="grid-rows-[0fr] opacity-0"
  >
    <div v-if="hasRemainder">
      <div class="overflow-hidden">
        <div class="space-y-2">
          <Label :id="`${uid}-remainder`">
            {{ t('duties.tasks.createView.schedule.remainder') }}
          </Label>
          <p class="text-sm text-muted-foreground">
            {{ t('duties.tasks.createView.schedule.remainderDesc') }}
          </p>
          <RadioGroup
            v-model="remainderMode"
            class="flex flex-col gap-3 pt-1 sm:flex-row sm:flex-wrap sm:gap-4"
            :aria-labelledby="`${uid}-remainder`"
          >
            <div class="flex items-center gap-2">
              <RadioGroupItem value="drop" id="rm-drop" />
              <Label for="rm-drop">{{
                t('duties.tasks.createView.schedule.remainderMode.drop')
              }}</Label>
            </div>
            <div class="flex items-center gap-2">
              <RadioGroupItem value="short" id="rm-short" />
              <Label for="rm-short">{{
                t('duties.tasks.createView.schedule.remainderMode.short')
              }}</Label>
            </div>
            <div class="flex items-center gap-2">
              <RadioGroupItem value="extend" id="rm-extend" />
              <Label for="rm-extend">{{
                t('duties.tasks.createView.schedule.remainderMode.extend')
              }}</Label>
            </div>
          </RadioGroup>
        </div>
      </div>
    </div>
  </Transition>

  <!-- Date exceptions -->
  <template v-if="showOverrides">
    <Separator />
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <p class="font-medium">{{ t('duties.tasks.createView.schedule.overrides') }}</p>
          <p class="text-sm text-muted-foreground">
            {{ t('duties.tasks.createView.schedule.overridesDesc') }}
          </p>
        </div>
        <Button
          :id="`${uid}-add-exception`"
          variant="outline"
          size="sm"
          class="shrink-0"
          :disabled="availableDates.length === 0"
          @click="addOverride"
        >
          <Plus class="h-4 w-4 sm:mr-1.5" aria-hidden="true" />
          <span class="max-sm:sr-only">{{
            t('duties.tasks.createView.schedule.addException')
          }}</span>
        </Button>
      </div>

      <!--
        A phone stacks it: the day with the bin beside it, start and end below.
        Side by side the row is wider than the screen.
      -->
      <div
        v-for="(override, index) in overrides"
        :key="index"
        role="group"
        :aria-label="t('duties.tasks.createView.schedule.exception', { n: index + 1 })"
        class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-3 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]"
        data-testid="schedule-exception"
      >
        <div class="min-w-0 space-y-2 max-sm:col-span-2">
          <Label :for="`${uid}-exception-${index}`">{{ t('duties.shifts.fields.date') }}</Label>
          <Select v-model="override.date">
            <SelectTrigger :id="`${uid}-exception-${index}`" class="w-full">
              <SelectValue :placeholder="t('duties.shifts.pickDate')" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="d in availableDates" :key="d" :value="d">
                {{ formatDateLabel(d) }}
              </SelectItem>
              <!-- Keep selected date visible even if filtered -->
              <SelectItem
                v-if="override.date && !availableDates.includes(override.date)"
                :value="override.date"
              >
                {{ formatDateLabel(override.date) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="min-w-0 space-y-2 max-sm:row-start-2">
          <Label :for="`${uid}-exception-${index}-start`">
            {{ t('duties.shifts.fields.startTime') }}
          </Label>
          <TimePicker
            :id="`${uid}-exception-${index}-start`"
            v-model="override.startTime"
            class="max-sm:w-full"
          />
        </div>
        <div class="min-w-0 space-y-2 max-sm:col-span-2 max-sm:row-start-2">
          <Label :for="`${uid}-exception-${index}-end`">
            {{ t('duties.shifts.fields.endTime') }}
          </Label>
          <TimePicker
            :id="`${uid}-exception-${index}-end`"
            v-model="override.endTime"
            class="max-sm:w-full"
            :aria-invalid="exceptionReversed(override) || undefined"
            :aria-describedby="
              exceptionReversed(override) ? `${uid}-exception-${index}-error` : undefined
            "
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          class="max-sm:col-start-3 max-sm:row-start-1"
          :aria-label="t('duties.tasks.createView.schedule.removeExceptionLabel')"
          @click="removeOverride(index)"
        >
          <Trash2 class="h-4 w-4 text-destructive" />
        </Button>
        <p
          v-if="exceptionReversed(override)"
          :id="`${uid}-exception-${index}-error`"
          class="text-destructive col-span-full text-xs"
        >
          {{ t('duties.tasks.createView.schedule.exceptionEndBeforeStart') }}
        </p>
      </div>
    </div>
  </template>
</template>
