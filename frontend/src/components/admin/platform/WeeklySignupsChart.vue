<script setup lang="ts">
import { computed, ref } from 'vue'

import { useI18n } from 'vue-i18n'

import type { WeeklySignups } from '@/client/types.gen'

/**
 * New accounts per ISO week, twelve plain CSS bars scaled to the busiest week.
 * Pointing at a bar, or moving through them with the arrow keys once the chart
 * has focus, writes that week's number into the line above. Screen readers get
 * a summary as the chart's label and every week in a list.
 */
const props = defineProps<{ weeks: WeeklySignups[] }>()

const { t } = useI18n()

const active = ref<number | null>(null)

/** The top of the scale: the busiest week rounded up to an even number, so the middle line is whole. */
const scale = computed(() => {
  const max = Math.max(1, ...props.weeks.map((w) => w.count))
  return Math.ceil(max / 2) * 2
})

const allZero = computed(() => props.weeks.every((w) => w.count === 0))

const tipFor = (w: WeeklySignups) =>
  t('adminPlatform.overview.chart.tip', { week: w.iso_week, count: w.count }, w.count)

const tip = computed(() => {
  const w = active.value === null ? undefined : props.weeks[active.value]
  return w ? tipFor(w) : t('adminPlatform.overview.chart.hint')
})

const summary = computed(() => {
  const ws = props.weeks
  if (ws.length === 0) return t('adminPlatform.overview.chart.title')
  const counts = ws.map((w) => w.count)
  return t('adminPlatform.overview.chart.summary', {
    first: ws[0]!.iso_week,
    last: ws[ws.length - 1]!.iso_week,
    min: Math.min(...counts),
    max: Math.max(...counts),
  })
})

/** First, middle and last week under the axis. */
const axisLabels = computed(() => {
  const ws = props.weeks
  if (ws.length === 0) return []
  const picks = [...new Set([0, Math.floor((ws.length - 1) / 2), ws.length - 1])]
  return picks.map((i) => t('adminPlatform.overview.chart.week', { week: ws[i]!.iso_week }))
})

function onKey(e: KeyboardEvent) {
  const last = props.weeks.length - 1
  if (last < 0) return
  const current = active.value ?? last
  let next: number | null = null
  if (e.key === 'ArrowLeft') next = Math.max(0, current - 1)
  else if (e.key === 'ArrowRight') next = Math.min(last, current + 1)
  else if (e.key === 'Home') next = 0
  else if (e.key === 'End') next = last
  if (next === null) return
  e.preventDefault()
  active.value = next
}
</script>

<template>
  <section
    aria-labelledby="overview-chart-heading"
    class="rounded-xl border bg-card p-5 text-card-foreground shadow-sm"
    data-testid="overview-weekly-signups"
  >
    <div class="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 id="overview-chart-heading" class="text-lg font-semibold">
        {{ t('adminPlatform.overview.chart.title') }}
      </h2>
      <span class="text-sm text-muted-foreground">{{ t('adminPlatform.overview.chart.range') }}</span>
    </div>
    <p
      class="mb-4 min-h-5 text-sm text-muted-foreground"
      aria-live="polite"
      data-testid="overview-chart-tip"
    >
      {{ allZero ? t('adminPlatform.overview.chart.empty') : tip }}
    </p>

    <div
      role="img"
      :aria-label="summary"
      tabindex="0"
      class="relative flex h-48 items-end gap-0.5 rounded-sm border-b border-border pr-6 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      data-testid="overview-chart-bars"
      @keydown="onKey"
      @focus="active = active ?? weeks.length - 1"
      @blur="active = null"
    >
      <div aria-hidden="true" class="absolute inset-x-0 top-0 border-t border-dashed" />
      <div aria-hidden="true" class="absolute inset-x-0 top-1/2 border-t border-dashed" />
      <span aria-hidden="true" class="absolute -top-4.5 right-0 text-[11px] text-muted-foreground">
        {{ scale }}
      </span>
      <span
        aria-hidden="true"
        class="absolute top-[calc(50%-1.125rem)] right-0 text-[11px] text-muted-foreground"
      >
        {{ scale / 2 }}
      </span>
      <div
        v-for="(w, i) in weeks"
        :key="w.week_start"
        aria-hidden="true"
        class="relative z-10 flex h-full flex-1 items-end justify-center"
        data-testid="overview-chart-bar"
        @mouseenter="active = i"
        @mouseleave="active = null"
      >
        <div
          class="w-[70%] max-w-8 rounded-t transition-colors"
          :class="active === i ? 'bg-primary/80' : 'bg-primary'"
          :style="{ height: `${(w.count / scale) * 100}%` }"
        />
      </div>
    </div>
    <div aria-hidden="true" class="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
      <span v-for="label in axisLabels" :key="label">{{ label }}</span>
    </div>
    <ul class="sr-only">
      <li v-for="w in weeks" :key="w.week_start">{{ tipFor(w) }}</li>
    </ul>

    <p class="mt-3.5 text-xs text-muted-foreground">
      {{ t('adminPlatform.overview.chart.footnote') }}
    </p>
  </section>
</template>
