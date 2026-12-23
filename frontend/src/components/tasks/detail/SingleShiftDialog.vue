<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'

import { type DateValue, parseDate } from '@internationalized/date'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import Button from '@/components/ui/button/Button.vue'
import { DatePicker } from '@/components/ui/date-picker'
import Input from '@/components/ui/input/Input.vue'
import Label from '@/components/ui/label/Label.vue'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'
import { TimePicker } from '@/components/ui/time-picker'

import LocationPicker from '@/components/locations/LocationPicker.vue'

import type { EventRead, TaskRead } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { clockMinutes, isPeopleCount } from '@/lib/schedule'

/**
 * Adds one shift to a task. Everything the task already says (place, category,
 * people per shift) is filled in, and the day is one of the event's.
 */
const props = defineProps<{ task: TaskRead }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ created: [] }>()

const { t } = useI18n()
const { get, post } = useAuthenticatedClient()
const uid = useId()

const title = ref('')
const description = ref('')
const date = ref<DateValue>()
const startTime = ref('')
const endTime = ref('')
const location = ref('')
const locationId = ref<string | null>(null)
const category = ref('')
const people = ref<number | ''>(1)

/** Messages show once "Create" was pressed, then follow what is typed. */
const tried = ref(false)
const saving = ref(false)

const event = ref<EventRead | null>(null)
const firstDay = computed(() => (event.value ? parseDate(event.value.start_date) : undefined))
const lastDay = computed(() => (event.value ? parseDate(event.value.end_date) : undefined))

async function loadEvent() {
  if (!props.task.event_id || event.value?.id === props.task.event_id) return
  try {
    event.value = (await get<{ data: EventRead }>({ url: `/events/${props.task.event_id}` })).data
  } catch {
    // Non-critical: the calendar then offers every day, and the server decides.
  }
}

function reset() {
  const { task } = props
  title.value = ''
  description.value = ''
  date.value = task.start_date === task.end_date ? parseDate(task.start_date) : undefined
  startTime.value = ''
  endTime.value = ''
  location.value = task.location ?? ''
  locationId.value = task.location_id ?? null
  category.value = task.category ?? ''
  people.value = task.people_per_shift ?? 1
  tried.value = false
}

watch(
  open,
  (isOpen) => {
    if (!isOpen) return
    reset()
    void loadEvent()
  },
  { immediate: true },
)

const missing = computed(() => ({
  date: !date.value,
  start: clockMinutes(startTime.value) === null,
  end: clockMinutes(endTime.value) === null,
  people: !isPeopleCount(people.value),
}))
type Field = keyof typeof missing.value

/** A single shift may run past midnight; say so, in case it was a slip. */
const endsNextDay = computed(() => {
  const [from, to] = [clockMinutes(startTime.value), clockMinutes(endTime.value)]
  return from !== null && to !== null && to <= from
})

const invalid = (field: Field) => (tried.value && missing.value[field]) || undefined
const errorId = (field: Field) => (invalid(field) ? `${uid}-${field}-error` : undefined)

async function submit() {
  if (saving.value) return
  tried.value = true
  const first = (['date', 'start', 'end', 'people'] as const).find((f) => missing.value[f])
  if (first) {
    await nextTick()
    document.getElementById(`${uid}-${first}`)?.focus()
    return
  }
  saving.value = true
  try {
    await post({
      url: '/shifts/',
      body: {
        task_id: props.task.id,
        // Named as the generated shifts are, unless it has a name of its own.
        title: title.value.trim() || `${props.task.name} ${startTime.value}-${endTime.value}`,
        description: description.value.trim() || undefined,
        date: date.value!.toString(),
        start_time: startTime.value,
        end_time: endTime.value,
        location_id: locationId.value,
        location: location.value || undefined,
        category: category.value || undefined,
        max_bookings: people.value,
      },
    })
    open.value = false
    toast.success(t('duties.shifts.created'))
    emit('created')
  } catch (error) {
    toastApiError(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <ResponsiveDialog v-model:open="open">
    <ResponsiveDialogContent data-testid="dialog-create-shift">
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle>{{ t('duties.tasks.detail.addSingleShift') }}</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>{{ task.name }}</ResponsiveDialogDescription>
      </ResponsiveDialogHeader>
      <form class="contents" novalidate @submit.prevent="submit">
        <ResponsiveDialogBody class="space-y-4 pb-2">
          <div class="space-y-2">
            <Label :for="`${uid}-date`">{{ t('duties.shifts.fields.date') }} *</Label>
            <DatePicker
              :id="`${uid}-date`"
              v-model="date"
              :placeholder="t('duties.shifts.pickDate')"
              :min-value="firstDay"
              :max-value="lastDay"
              :highlight="firstDay"
              :aria-invalid="invalid('date')"
              :aria-describedby="errorId('date')"
            />
            <p v-if="invalid('date')" :id="errorId('date')" class="text-xs text-destructive">
              {{ t('common.validation.required') }}
            </p>
          </div>
          <div class="space-y-2">
            <div class="grid grid-cols-2 gap-4">
              <div class="space-y-2">
                <Label :for="`${uid}-start`">{{ t('duties.shifts.fields.startTime') }} *</Label>
                <TimePicker
                  :id="`${uid}-start`"
                  v-model="startTime"
                  data-testid="input-shift-start"
                  :aria-invalid="invalid('start')"
                  :aria-describedby="errorId('start')"
                />
                <p v-if="invalid('start')" :id="errorId('start')" class="text-xs text-destructive">
                  {{ t('common.validation.required') }}
                </p>
              </div>
              <div class="space-y-2">
                <Label :for="`${uid}-end`">{{ t('duties.shifts.fields.endTime') }} *</Label>
                <TimePicker
                  :id="`${uid}-end`"
                  v-model="endTime"
                  data-testid="input-shift-end"
                  :aria-invalid="invalid('end')"
                  :aria-describedby="errorId('end')"
                />
                <p v-if="invalid('end')" :id="errorId('end')" class="text-xs text-destructive">
                  {{ t('common.validation.required') }}
                </p>
              </div>
            </div>
            <p role="status" class="text-xs text-muted-foreground empty:hidden">
              <template v-if="endsNextDay">{{ t('duties.shifts.endsNextDay') }}</template>
            </p>
          </div>
          <div class="space-y-2">
            <Label :for="`${uid}-people`">
              {{ t('duties.tasks.createView.schedule.peoplePerShift') }} *
            </Label>
            <Input
              :id="`${uid}-people`"
              v-model.number="people"
              type="number"
              inputmode="numeric"
              min="1"
              step="1"
              :aria-invalid="invalid('people')"
              :aria-describedby="errorId('people')"
            />
            <p v-if="invalid('people')" :id="errorId('people')" class="text-xs text-destructive">
              {{ t('common.validation.numberMin', { min: 1 }) }}
            </p>
          </div>
          <div class="grid items-start gap-4 sm:grid-cols-2">
            <div class="space-y-2">
              <Label :for="`${uid}-location`">{{ t('duties.shifts.fields.location') }}</Label>
              <LocationPicker
                v-model:location-id="locationId"
                v-model:text="location"
                :event-id="task.event_id"
                :input-id="`${uid}-location`"
                priority
              />
            </div>
            <div class="space-y-2">
              <Label :for="`${uid}-category`">{{ t('duties.shifts.fields.category') }}</Label>
              <Input :id="`${uid}-category`" v-model="category" />
            </div>
          </div>
          <div class="space-y-2">
            <Label :for="`${uid}-title`">{{ t('duties.shifts.fields.title') }}</Label>
            <Input :id="`${uid}-title`" v-model="title" data-testid="input-shift-title" />
          </div>
          <div class="space-y-2">
            <Label :for="`${uid}-description`">{{ t('duties.shifts.fields.description') }}</Label>
            <Input :id="`${uid}-description`" v-model="description" />
          </div>
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button type="button" variant="outline" @click="open = false">
            {{ t('common.actions.cancel') }}
          </Button>
          <Button
            type="submit"
            class="aria-disabled:opacity-50"
            :aria-disabled="saving || undefined"
            data-testid="btn-create-shift"
          >
            {{ t('common.actions.create') }}
          </Button>
        </ResponsiveDialogFooter>
      </form>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>
