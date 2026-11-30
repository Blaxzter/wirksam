<script setup lang="ts">
import { computed, ref } from 'vue'

import { useI18n } from 'vue-i18n'

import ScrollRow from '@/components/utils/ScrollRow.vue'

import { dailyTotalHours, formatHour } from '@/lib/availability-grid'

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

const fromLabel = computed(() => formatHour(props.from))
const toLabel = computed(() => formatHour(props.to, true))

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
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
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
    <div class="mb-3 flex items-baseline justify-between">
      <div class="text-muted-foreground text-xs">
        <span>{{ t('duties.availability.fields.startTime') }}</span>
        <strong class="text-foreground mx-1.5 text-[15px] font-semibold">{{ fromLabel }}</strong>
        <span>—</span>
        <strong class="text-foreground mx-1.5 text-[15px] font-semibold">{{ toLabel }}</strong>
        <span v-if="endsNextDay" data-testid="daily-ends-next-day">
          {{ t('duties.availability.nextMorning') }}
        </span>
      </div>
      <div class="text-muted-foreground text-[11px]">
        {{ t('duties.availability.dailyTotalHours', { count: totalHours }) }}
      </div>
    </div>

    <div
      ref="trackEl"
      data-testid="daily-track"
      class="bg-background border-border relative h-11 select-none rounded-md border"
    >
      <div
        v-for="tick in ticks"
        :key="tick.at"
        class="bg-border/70 absolute top-0 bottom-0 w-px"
        :style="{ left: `${tick.at}%` }"
      >
        <div
          class="text-muted-foreground absolute -top-4 -translate-x-1/2 text-[9px] font-semibold"
        >
          {{ tick.label }}
        </div>
      </div>

      <div
        class="bg-primary/90 absolute top-1 bottom-1 rounded"
        :style="{ left: `${fromPct}%`, width: `${toPct - fromPct}%` }"
      />

      <div
        class="absolute top-0 bottom-0 flex w-5 cursor-ew-resize items-center justify-center"
        :style="{ left: `${fromPct}%`, transform: 'translateX(-50%)' }"
        @pointerdown="(e) => handleDown('from', e)"
      >
        <div class="bg-foreground h-7 w-1 rounded-sm shadow-sm" />
      </div>
      <div
        class="absolute top-0 bottom-0 flex w-5 cursor-ew-resize items-center justify-center"
        :style="{ left: `${toPct}%`, transform: 'translateX(-50%)' }"
        @pointerdown="(e) => handleDown('to', e)"
      >
        <div class="bg-foreground h-7 w-1 rounded-sm shadow-sm" />
      </div>
    </div>

    <!-- Day chips: click to toggle availability for that day. Horizontally
         scrollable on small screens; flex-grow on wide screens so they fill. -->
    <ScrollRow class="mt-3" content-class="gap-2 py-1">
      <button
        v-for="(d, i) in days"
        :key="i"
        type="button"
        :data-testid="`daily-day-${i}`"
        :aria-pressed="!excludedDays.has(i)"
        class="flex min-w-[88px] shrink-0 grow basis-0 cursor-pointer flex-col items-center gap-0.5 rounded-lg border px-2 py-2.5 text-center transition-colors"
        :class="
          excludedDays.has(i)
            ? 'border-border bg-background text-muted-foreground/70 hover:border-primary/40'
            : 'border-primary bg-primary/10 text-primary hover:bg-primary/20'
        "
        @click="toggleDay(i)"
      >
        <span class="text-[10px] font-semibold uppercase tracking-wider">
          {{ d.toLocaleDateString(locale, { weekday: 'short' }) }}
        </span>
        <span class="text-[15px] font-semibold leading-none">{{ d.getDate() }}</span>
        <span class="text-[10px] font-medium opacity-75">
          {{ excludedDays.has(i) ? '—' : `${fromLabel}–${toLabel}` }}
        </span>
      </button>
    </ScrollRow>
  </div>
</template>
