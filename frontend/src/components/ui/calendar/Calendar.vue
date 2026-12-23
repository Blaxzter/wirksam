<script lang="ts" setup>
import type { HTMLAttributes, Ref } from 'vue'
import { computed, toRaw } from 'vue'

import { endOfMonth, getLocalTimeZone, startOfMonth, today } from '@internationalized/date'
import { createReusableTemplate, reactiveOmit, useVModel } from '@vueuse/core'
import type { CalendarRootEmits, CalendarRootProps, DateValue } from 'reka-ui'
import { CalendarRoot, useDateFormatter, useForwardPropsEmits } from 'reka-ui'
import { createYear, createYearRange, toDate } from 'reka-ui/date'
import { useI18n } from 'vue-i18n'

import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

import { cn } from '@/lib/utils'

import type { LayoutTypes } from '.'
import {
  CalendarCell,
  CalendarCellTrigger,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHead,
  CalendarGridRow,
  CalendarHeadCell,
  CalendarHeader,
  CalendarHeading,
  CalendarNextButton,
  CalendarPrevButton,
} from '.'

export type MarkerVariant = 'default' | 'start' | 'end' | 'today'

const markerColors: Record<MarkerVariant, string> = {
  default: 'bg-primary',
  start: 'bg-green-500',
  end: 'bg-red-500',
  today: 'bg-blue-500',
}

const props = withDefaults(
  defineProps<
    CalendarRootProps & {
      class?: HTMLAttributes['class']
      layout?: LayoutTypes
      yearRange?: DateValue[]
      highlight?: DateValue
      /** Set of ISO date strings (YYYY-MM-DD) to show dot indicators on */
      markedDays?: Set<string>
      /** Map of ISO date strings to marker variants for colored dots */
      markers?: Map<string, MarkerVariant>
    }
  >(),
  {
    modelValue: undefined,
    layout: undefined,
    highlight: undefined,
    markedDays: undefined,
    markers: undefined,
  },
)
const emits = defineEmits<CalendarRootEmits>()

const delegatedProps = reactiveOmit(
  props,
  'class',
  'layout',
  'placeholder',
  'highlight',
  'markedDays',
  'markers',
)

const { t } = useI18n()

function isHighlighted(date: DateValue): boolean {
  return !!props.highlight && date.compare(props.highlight) === 0
}

function toIso(date: DateValue): string {
  return `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`
}

function isMarked(date: DateValue): boolean {
  if (props.markers) return props.markers.has(toIso(date))
  if (!props.markedDays) return false
  return props.markedDays.has(toIso(date))
}

function markerColor(date: DateValue): string {
  if (props.markers) {
    const variant = props.markers.get(toIso(date))
    return variant ? markerColors[variant] : markerColors.default
  }
  return markerColors.default
}

/** The nearest day that may be chosen. */
function withinBounds(date: DateValue): DateValue {
  if (props.minValue && date.compare(props.minValue) < 0) return props.minValue
  if (props.maxValue && date.compare(props.maxValue) > 0) return props.maxValue
  return date
}

const chosen = computed(() =>
  Array.isArray(props.modelValue) ? props.modelValue[0] : props.modelValue,
)

const visibleDay = useVModel(props, 'placeholder', emits, {
  passive: true,
  defaultValue: withinBounds(props.defaultPlaceholder ?? chosen.value ?? today(getLocalTimeZone())),
}) as Ref<DateValue>

/**
 * The day that takes focus, which also decides the month on screen: at first
 * the chosen day, else today. Not stock: kept inside min/max, because reka makes
 * no other day of its month reachable by keyboard when this one is disabled.
 */
const placeholder = computed({
  get: () => visibleDay.value,
  set: (date: DateValue) => {
    visibleDay.value = withinBounds(date)
  },
})

/** A month of the menu with no day in it that may be chosen. */
function isMonthOutOfBounds(month: DateValue): boolean {
  const { minValue, maxValue } = props
  return (
    (!!minValue && endOfMonth(month).compare(minValue) < 0) ||
    (!!maxValue && startOfMonth(month).compare(maxValue) > 0)
  )
}

const formatter = useDateFormatter(props.locale ?? 'en')

const yearRange = computed(() => {
  return (
    props.yearRange ??
    createYearRange({
      start:
        props?.minValue ??
        (toRaw(props.placeholder) ?? props.defaultPlaceholder ?? today(getLocalTimeZone())).cycle(
          'year',
          -100,
        ),

      end:
        props?.maxValue ??
        (toRaw(props.placeholder) ?? props.defaultPlaceholder ?? today(getLocalTimeZone())).cycle(
          'year',
          10,
        ),
    })
  )
})

const [DefineMonthTemplate, ReuseMonthTemplate] = createReusableTemplate<{ date: DateValue }>()
const [DefineYearTemplate, ReuseYearTemplate] = createReusableTemplate<{ date: DateValue }>()

const forwarded = useForwardPropsEmits(delegatedProps, emits)
</script>

<template>
  <DefineMonthTemplate v-slot="{ date }">
    <div class="**:data-[slot=native-select-icon]:right-1">
      <div class="relative">
        <div class="absolute inset-0 flex h-full items-center text-sm pl-2 pointer-events-none">
          {{ formatter.custom(toDate(date), { month: 'short' }) }}
        </div>
        <NativeSelect
          :aria-label="t('utils.calendar.month')"
          :model-value="date.month"
          class="text-xs h-8 pr-6 pl-2 text-transparent relative"
          @change="
            (e: Event) => {
              placeholder = placeholder.set({
                month: Number((e?.target as any)?.value),
              })
            }
          "
        >
          <NativeSelectOption
            v-for="month in createYear({ dateObj: date })"
            :key="month.toString()"
            :value="month.month"
            :disabled="isMonthOutOfBounds(month)"
          >
            {{ formatter.custom(toDate(month), { month: 'short' }) }}
          </NativeSelectOption>
        </NativeSelect>
      </div>
    </div>
  </DefineMonthTemplate>

  <DefineYearTemplate v-slot="{ date }">
    <div class="**:data-[slot=native-select-icon]:right-1">
      <div class="relative">
        <div class="absolute inset-0 flex h-full items-center text-sm pl-2 pointer-events-none">
          {{ formatter.custom(toDate(date), { year: 'numeric' }) }}
        </div>
        <NativeSelect
          :aria-label="t('utils.calendar.year')"
          :model-value="date.year"
          class="text-xs h-8 pr-6 pl-2 text-transparent relative"
          @change="
            (e: Event) => {
              placeholder = placeholder.set({
                year: Number((e?.target as any)?.value),
              })
            }
          "
        >
          <NativeSelectOption v-for="year in yearRange" :key="year.toString()" :value="year.year">
            {{ formatter.custom(toDate(year), { year: 'numeric' }) }}
          </NativeSelectOption>
        </NativeSelect>
      </div>
    </div>
  </DefineYearTemplate>

  <CalendarRoot
    v-slot="{ grid, weekDays, date }"
    v-bind="forwarded"
    v-model:placeholder="placeholder"
    data-slot="calendar"
    :class="cn('p-3', props.class)"
  >
    <CalendarHeader class="pt-0">
      <nav class="flex items-center gap-1 absolute top-0 inset-x-0 justify-between">
        <CalendarPrevButton>
          <slot name="calendar-prev-icon" />
        </CalendarPrevButton>
        <CalendarNextButton>
          <slot name="calendar-next-icon" />
        </CalendarNextButton>
      </nav>

      <slot
        name="calendar-heading"
        :date="date"
        :month="ReuseMonthTemplate"
        :year="ReuseYearTemplate"
      >
        <template v-if="layout === 'month-and-year'">
          <div class="flex items-center justify-center gap-1">
            <ReuseMonthTemplate :date="date" />
            <ReuseYearTemplate :date="date" />
          </div>
        </template>
        <template v-else-if="layout === 'month-only'">
          <div class="flex items-center justify-center gap-1">
            <ReuseMonthTemplate :date="date" />
            {{ formatter.custom(toDate(date), { year: 'numeric' }) }}
          </div>
        </template>
        <template v-else-if="layout === 'year-only'">
          <div class="flex items-center justify-center gap-1">
            {{ formatter.custom(toDate(date), { month: 'short' }) }}
            <ReuseYearTemplate :date="date" />
          </div>
        </template>
        <template v-else>
          <CalendarHeading />
        </template>
      </slot>
    </CalendarHeader>

    <div class="flex flex-col gap-y-4 mt-4 sm:flex-row sm:gap-x-4 sm:gap-y-0">
      <CalendarGrid v-for="month in grid" :key="month.value.toString()">
        <CalendarGridHead>
          <CalendarGridRow>
            <CalendarHeadCell v-for="day in weekDays" :key="day">
              {{ day }}
            </CalendarHeadCell>
          </CalendarGridRow>
        </CalendarGridHead>
        <CalendarGridBody>
          <CalendarGridRow
            v-for="(weekDates, index) in month.rows"
            :key="`weekDate-${index}`"
            class="mt-2 w-full"
          >
            <CalendarCell v-for="weekDate in weekDates" :key="weekDate.toString()" :date="weekDate">
              <CalendarCellTrigger
                :day="weekDate"
                :month="month.value"
                :class="isHighlighted(weekDate) ? 'bg-accent text-accent-foreground' : undefined"
              />
              <span
                v-if="isMarked(weekDate) && weekDate.month === month.value.month"
                class="absolute bottom-1 left-1/2 -translate-x-1/2 size-1 rounded-full pointer-events-none"
                :class="markerColor(weekDate)"
              />
            </CalendarCell>
          </CalendarGridRow>
        </CalendarGridBody>
      </CalendarGrid>
    </div>
  </CalendarRoot>
</template>
