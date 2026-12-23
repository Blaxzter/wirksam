<script setup lang="ts">
import { computed } from 'vue'

import { Calendar, CircleDot, Clock } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import AvailabilityPaintGrid from '@/components/events/AvailabilityPaintGrid.vue'
import DailyWindowPicker from '@/components/events/DailyWindowPicker.vue'

import { availabilityTotals } from '@/lib/availability-grid'

type AvailabilityType = 'fully_available' | 'specific_dates' | 'time_range'

const props = defineProps<{
  days: Date[]
  hours: number[]
  mode: AvailabilityType
  avail: Set<string>
  dailyFrom: number
  dailyTo: number
  dailyExcluded: Set<number>
  /** Where the daily slider's 24 hours start (the hour before which nothing is offered). */
  dailyTrackStart?: number
  /**
   * While the saved availability is still loading. Whatever is picked before
   * it arrives would be overwritten by it, so nothing can be picked yet.
   */
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:mode': [value: AvailabilityType]
  'update:avail': [value: Set<string>]
  'update:dailyFrom': [value: number]
  'update:dailyTo': [value: number]
  'update:dailyExcluded': [value: Set<number>]
}>()

defineSlots<{
  /** Beside the hour grid's hint, in the "specific times" mode only. */
  'grid-actions'?: () => unknown
}>()

const { t } = useI18n()

const totals = computed(() =>
  availabilityTotals(
    {
      mode: props.mode,
      cells: props.avail,
      from: props.dailyFrom,
      to: props.dailyTo,
      excluded: props.dailyExcluded,
    },
    props.days.length,
    props.hours.length,
  ),
)
const totalHours = computed(() => totals.value.hours)
const totalDays = computed(() => totals.value.days)

const modes: { key: AvailabilityType; title: string; sub: string; icon: unknown }[] = [
  {
    key: 'fully_available',
    title: t('duties.availability.modeFull'),
    sub: t('duties.availability.modeFullSub'),
    icon: CircleDot,
  },
  {
    key: 'time_range',
    title: t('duties.availability.modeTimeRange'),
    sub: t('duties.availability.modeTimeRangeSub'),
    icon: Clock,
  },
  {
    key: 'specific_dates',
    title: t('duties.availability.modeSpecific'),
    sub: t('duties.availability.modeSpecificSub'),
    icon: Calendar,
  },
]

const shortModes: { key: AvailabilityType; label: string }[] = [
  { key: 'fully_available', label: t('duties.availability.modeShort.full') },
  { key: 'time_range', label: t('duties.availability.modeShort.time_range') },
  { key: 'specific_dates', label: t('duties.availability.modeShort.specific') },
]

const daysWord = computed(() => t('duties.availability.days', totalDays.value))
</script>

<template>
  <div class="space-y-4">
    <!-- Mode picker (desktop): cards with summary box -->
    <div class="hidden gap-5 sm:flex" data-testid="availability-mode-picker">
      <div class="flex-1">
        <div class="text-muted-foreground mb-2 text-[11px] font-semibold uppercase tracking-wider">
          {{ t('duties.availability.typeLabel') }}
        </div>
        <div class="flex gap-2" role="group" :aria-label="t('duties.availability.typeLabel')">
          <button
            v-for="m in modes"
            :key="m.key"
            type="button"
            :disabled="disabled"
            :aria-pressed="mode === m.key"
            :data-testid="`availability-type-${m.key}`"
            class="flex flex-1 items-center gap-3 rounded-lg border p-3 text-left transition-colors disabled:cursor-wait"
            :class="
              mode === m.key
                ? 'border-primary bg-primary/10'
                : 'border-border bg-background hover:border-primary/40'
            "
            @click="emit('update:mode', m.key)"
          >
            <div
              class="flex size-9 shrink-0 items-center justify-center rounded-md border"
              :class="
                mode === m.key
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-card text-muted-foreground'
              "
            >
              <component :is="m.icon" class="size-5" />
            </div>
            <div class="min-w-0">
              <div
                class="text-[13px] font-semibold leading-tight"
                :class="mode === m.key ? 'text-primary' : 'text-foreground'"
              >
                {{ m.title }}
              </div>
              <div class="text-muted-foreground mt-0.5 text-[11px]">{{ m.sub }}</div>
            </div>
          </button>
        </div>
      </div>

      <!-- Summary chip -->
      <div class="bg-primary/10 w-[220px] shrink-0 rounded-lg p-3.5">
        <div class="text-primary text-[11px] font-semibold uppercase tracking-wider">
          {{ t('duties.availability.yourSummary') }}
        </div>
        <div class="mt-1 flex items-baseline gap-1.5">
          <span class="text-primary text-2xl font-bold leading-none tracking-tight">
            {{ totalHours }}
          </span>
          <span class="text-primary text-xs font-medium">
            {{ t('duties.availability.hours', totalHours) }}
          </span>
          <span class="text-primary" aria-hidden="true">·</span>
          <span class="text-primary text-lg font-bold tracking-tight">{{ totalDays }}</span>
          <span class="text-primary text-xs font-medium">
            {{ daysWord }}
          </span>
        </div>
        <div class="text-primary mt-1 text-[11px]">
          {{ t('duties.availability.summaryHint') }}
        </div>
      </div>
    </div>

    <!-- Mobile mode picker: 3 segmented buttons -->
    <div class="sm:hidden">
      <div
        class="mb-3 flex gap-1.5"
        role="group"
        :aria-label="t('duties.availability.typeLabel')"
        data-testid="availability-mode-picker"
      >
        <button
          v-for="m in shortModes"
          :key="m.key"
          type="button"
          :disabled="disabled"
          :aria-pressed="mode === m.key"
          :data-testid="`availability-type-${m.key}`"
          class="min-h-11 min-w-0 flex-1 rounded-md border px-2 py-2 text-center text-[13px] font-semibold transition-colors disabled:cursor-wait"
          :class="
            mode === m.key
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-card text-foreground'
          "
          @click="emit('update:mode', m.key)"
        >
          {{ m.label }}
        </button>
      </div>

      <div class="bg-primary/10 mb-3 flex items-center gap-3 rounded-lg p-2.5">
        <div class="min-w-0 flex-1">
          <div class="text-primary text-[11px] font-semibold uppercase tracking-wider">
            {{ t('duties.availability.summary') }}
          </div>
          <div class="text-primary text-lg font-bold tracking-tight leading-tight">
            {{ totalHours }}h · {{ totalDays }} {{ daysWord }}
          </div>
        </div>
      </div>
    </div>

    <!-- Mode-specific content -->
    <div
      v-if="mode === 'fully_available'"
      data-testid="availability-editor"
      :class="{ 'pointer-events-none': disabled }"
    >
      <div
        class="bg-primary/10 border-primary rounded-lg border-[1.5px] border-dashed p-6 text-center"
      >
        <div class="text-primary text-lg font-semibold tracking-tight">
          {{ t('duties.availability.fullyAvailableDays', { count: days.length }, days.length) }}
        </div>
        <div class="text-primary mt-1 text-[12px]">
          {{ t('duties.availability.fullyAvailableHint') }}
        </div>
      </div>
    </div>

    <div
      v-else-if="mode === 'time_range'"
      data-testid="availability-editor"
      :class="{ 'pointer-events-none': disabled }"
    >
      <DailyWindowPicker
        :days="days"
        :from="dailyFrom"
        :to="dailyTo"
        :excluded-days="dailyExcluded"
        :track-start="dailyTrackStart ?? 0"
        @update:from="(v) => emit('update:dailyFrom', v)"
        @update:to="(v) => emit('update:dailyTo', v)"
        @update:excluded-days="(v) => emit('update:dailyExcluded', v)"
      />
    </div>

    <div v-else data-testid="availability-editor" :class="{ 'pointer-events-none': disabled }">
      <AvailabilityPaintGrid
        :days="days"
        :hours="hours"
        :model-value="avail"
        @update:model-value="(v) => emit('update:avail', v)"
      >
        <template #actions><slot name="grid-actions" /></template>
      </AvailabilityPaintGrid>
    </div>
  </div>
</template>
