<script setup lang="ts">
import { computed, ref, useId } from 'vue'

import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import Label from '@/components/ui/label/Label.vue'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import ScrollRow from '@/components/utils/ScrollRow.vue'

import { dailyTotalHours, formatHour, localIsoDate } from '@/lib/availability-grid'

const props = withDefaults(
  defineProps<{
    days: Date[]
    /** Hours on the track: 22 and 26 say 22:00–02:00. */
    from: number
    to: number
    excludedDays: Set<number>
    /**
     * Where the track's 24 hours start. 0 is a calendar day; an evening event
     * starts it in the afternoon, so a window past midnight is one drag.
     */
    trackStart?: number
  }>(),
  { trackStart: 0 },
)

const emit = defineEmits<{
  'update:from': [value: number]
  'update:to': [value: number]
  'update:excludedDays': [value: Set<number>]
}>()

const { t, locale } = useI18n()
const { formatDateLabel } = useFormatters()
const id = useId()

const trackEl = ref<HTMLDivElement | null>(null)

const SPAN = 24

const pct = (h: number) => ((h - props.trackStart) / SPAN) * 100
const fromPct = computed(() => pct(props.from))
const toPct = computed(() => pct(props.to))
const enabledDayCount = computed(() => props.days.length - props.excludedDays.size)
const totalHours = computed(() =>
  dailyTotalHours(props.from, props.to, enabledDayCount.value),
)
/** The window ends after midnight, on the next day. */
const endsNextDay = computed(() => props.to > SPAN)

function toggleDay(di: number) {
  const next = new Set(props.excludedDays)
  if (next.has(di)) next.delete(di)
  else next.add(di)
  emit('update:excludedDays', next)
}

/** "Wed, Dec 23, 09:00–17:00": the chip's own text has no month. */
function dayLabel(d: Date, di: number): string {
  const day = formatDateLabel(localIsoDate(d))
  return props.excludedDays.has(di) ? day : `${day}, ${fromLabel.value}–${toLabel.value}`
}

const fromLabel = computed(() => formatHour(props.from))
const toLabel = computed(() => formatHour(props.to, true))

// ── Choosing the hours from a list ──────────────────────────────────────────
// What everyone can use; dragging the bar below is the quick way for a mouse.

const track = computed(() => Array.from({ length: SPAN + 1 }, (_, i) => props.trackStart + i))
const fromOptions = computed(() => track.value.slice(0, -1))
const toOptions = computed(() => track.value.slice(1))

const endLabel = (h: number) =>
  h > SPAN
    ? `${formatHour(h, true)} (${t('duties.availability.nextMorning')})`
    : formatHour(h, true)

/** A start at or after the end takes the end along, and the other way round. */
function setFrom(h: number) {
  if (h >= props.to) {
    emit('update:to', Math.min(h + props.to - props.from, props.trackStart + SPAN))
  }
  emit('update:from', h)
}
function setTo(h: number) {
  if (h <= props.from) {
    emit('update:from', Math.max(h - (props.to - props.from), props.trackStart))
  }
  emit('update:to', h)
}

function handleDown(edge: 'from' | 'to', e: PointerEvent) {
  e.preventDefault()
  ;(e.target as Element).setPointerCapture?.(e.pointerId)

  const move = (ev: PointerEvent) => {
    const track = trackEl.value
    if (!track) return
    const r = track.getBoundingClientRect()
    const share = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width))
    const h = Math.round(props.trackStart + share * SPAN)
    if (edge === 'from') {
      emit('update:from', Math.min(h, props.to - 1))
    } else {
      emit('update:to', Math.max(h, props.from + 1))
    }
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}

// Every third hour on the track, labelled with its clock hour.
const ticks = computed(() => {
  const out: { at: number; label: string }[] = []
  for (let h = props.trackStart; h <= props.trackStart + SPAN; h += 1) {
    if (h % 3 !== 0) continue
    out.push({ at: pct(h), label: h === SPAN && props.trackStart === 0 ? '24' : String(h % SPAN) })
  }
  return out
})
</script>

<template>
  <div>
    <div class="mb-7 flex flex-wrap items-end gap-3">
      <div class="space-y-1.5 max-sm:flex-1">
        <Label :for="`${id}-from`">{{ t('duties.availability.fields.startTime') }}</Label>
        <Select :model-value="String(from)" @update:model-value="(v) => setFrom(Number(v))">
          <SelectTrigger
            :id="`${id}-from`"
            class="max-sm:w-full max-sm:data-[size=default]:h-11 sm:min-w-28"
            data-testid="daily-from"
          >
            <SelectValue>{{ fromLabel }}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="h in fromOptions" :key="h" :value="String(h)">
              {{ formatHour(h) }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div class="space-y-1.5 max-sm:flex-1">
        <Label :for="`${id}-to`">{{ t('duties.availability.fields.endTime') }}</Label>
        <Select :model-value="String(to)" @update:model-value="(v) => setTo(Number(v))">
          <SelectTrigger
            :id="`${id}-to`"
            class="max-sm:w-full max-sm:data-[size=default]:h-11 sm:min-w-28"
            :aria-describedby="endsNextDay ? `${id}-next` : undefined"
            data-testid="daily-to"
          >
            <SelectValue>{{ toLabel }}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="h in toOptions" :key="h" :value="String(h)">
              {{ endLabel(h) }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p
        class="text-muted-foreground flex flex-wrap gap-x-2 text-xs max-sm:basis-full sm:min-h-9 sm:items-center"
      >
        <span
          v-if="endsNextDay"
          :id="`${id}-next`"
          class="text-foreground"
          data-testid="daily-ends-next-day"
        >
          {{ t('duties.availability.nextMorning') }}
        </span>
        <span>{{ t('duties.availability.dailyTotalHours', { count: totalHours }) }}</span>
      </p>
    </div>

    <!-- The same two hours to drag; the fields above say and set them for everyone. -->
    <div
      ref="trackEl"
      data-testid="daily-track"
      aria-hidden="true"
      class="bg-background border-border relative h-11 select-none rounded-md border"
    >
      <div
        v-for="tick in ticks"
        :key="tick.at"
        class="bg-border/70 absolute top-0 bottom-0 w-px"
        :style="{ left: `${tick.at}%` }"
      >
        <div
          class="text-muted-foreground absolute -top-[18px] -translate-x-1/2 text-[11px] font-medium"
        >
          {{ tick.label }}
        </div>
      </div>

      <div
        class="bg-primary/90 absolute top-1 bottom-1 rounded"
        :style="{ left: `${fromPct}%`, width: `${toPct - fromPct}%` }"
      />

      <div
        class="absolute top-0 bottom-0 flex w-5 cursor-ew-resize touch-pan-y items-center pointer-coarse:w-10 justify-center"
        :style="{ left: `${fromPct}%`, transform: 'translateX(-50%)' }"
        @pointerdown="(e) => handleDown('from', e)"
      >
        <div class="bg-foreground h-7 w-1 rounded-sm shadow-sm" />
      </div>
      <div
        class="absolute top-0 bottom-0 flex w-5 cursor-ew-resize touch-pan-y items-center pointer-coarse:w-10 justify-center"
        :style="{ left: `${toPct}%`, transform: 'translateX(-50%)' }"
        @pointerdown="(e) => handleDown('to', e)"
      >
        <div class="bg-foreground h-7 w-1 rounded-sm shadow-sm" />
      </div>
    </div>

    <!-- Day chips: click to toggle availability for that day. Horizontally
         scrollable on small screens; flex-grow on wide screens so they fill. -->
    <p class="text-muted-foreground mt-4 text-xs">{{ t('duties.availability.dailyDaysHint') }}</p>
    <ScrollRow class="mt-1" content-class="gap-2 py-1">
      <button
        v-for="(d, i) in days"
        :key="i"
        type="button"
        :data-testid="`daily-day-${i}`"
        :aria-label="dayLabel(d, i)"
        :aria-pressed="!excludedDays.has(i)"
        class="focus-visible:ring-ring/50 flex min-w-[88px] shrink-0 grow basis-0 cursor-pointer flex-col items-center gap-0.5 rounded-lg border px-2 py-2.5 text-center outline-none transition-colors focus-visible:ring-[3px]"
        :class="
          excludedDays.has(i)
            ? 'border-border bg-background text-muted-foreground hover:border-primary/40'
            : 'border-primary bg-primary/10 text-primary hover:bg-primary/20'
        "
        @click="toggleDay(i)"
      >
        <span class="text-[11px] font-semibold uppercase">
          {{ d.toLocaleDateString(locale, { weekday: 'short' }) }}
        </span>
        <span class="text-[15px] font-semibold leading-none">{{ d.getDate() }}</span>
        <span class="text-[11px] font-medium">
          {{ excludedDays.has(i) ? '—' : `${fromLabel}–${toLabel}` }}
        </span>
      </button>
    </ScrollRow>
  </div>
</template>
