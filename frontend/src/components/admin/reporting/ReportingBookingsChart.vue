<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { VisAxis, VisCrosshair, VisStackedBar, VisTooltip, VisXYContainer } from '@unovis/vue'
import { useElementSize } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

import {
  type TrendBar,
  type TrendGranularity,
  trendBars,
} from '@/components/admin/reporting/bookingsTrend'
import { useReportNumbers } from '@/components/admin/reporting/useReportNumbers'

import type { BookingsTrendPoint } from '@/client/types.gen'

/**
 * Bookings per day or month as bars, cancelled ones on top of the confirmed.
 * Pointing at (or tapping) a day names it with its numbers; a screen reader
 * gets the same numbers as a table.
 */
const props = defineProps<{
  trend: BookingsTrendPoint[]
}>()

const { t, locale } = useI18n()
const { formatCount } = useReportNumbers()

const GRANULARITIES: TrendGranularity[] = ['day', 'month']
const granularity = ref<TrendGranularity>('day')

const bars = computed(() => trendBars(props.trend, granularity.value))
/** What the table lists: the days something was booked, not the empty ones between. */
const booked = computed(() => bars.value.filter((b) => b.confirmed + b.cancelled > 0))

// Two months of days still read as days; anything longer starts by month.
watch(
  () => trendBars(props.trend, 'day').length > 62,
  (isLong) => {
    if (isLong) granularity.value = 'month'
  },
  { immediate: true },
)

function label(bar: TrendBar | undefined, long = false): string {
  if (!bar) return ''
  const [year, month, day] = bar.key.split('-').map(Number)
  const date = new Date(year!, month! - 1, day ?? 1)
  if (granularity.value === 'month') {
    return date.toLocaleDateString(locale.value, {
      year: 'numeric',
      month: long ? 'long' : 'short',
    })
  }
  return date.toLocaleDateString(
    locale.value,
    long
      ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
      : { day: 'numeric', month: 'short' },
  )
}

// Cancelled is neutral: the event's own colour, which confirmed wears, can be
// any colour at all, red included.
const SERIES = [
  { key: 'confirmed', color: 'var(--color-primary)', dot: 'bg-primary' },
  {
    key: 'cancelled',
    color: 'color-mix(in oklab, var(--color-muted-foreground) 60%, transparent)',
    dot: 'bg-muted-foreground/60',
  },
] as const

const seriesLabel = (key: 'confirmed' | 'cancelled') =>
  key === 'confirmed'
    ? t('admin.reporting.overview.confirmedBookings')
    : t('admin.reporting.overview.cancelledBookings')

const x = (_: TrendBar, i: number) => i
const y = [(d: TrendBar) => d.confirmed, (d: TrendBar) => d.cancelled]
const barColor = (_: TrendBar, i: number) => SERIES[i]?.color ?? ''

/** Half a bar of room at either end, so the first and last are drawn whole. */
const xDomain = computed<[number, number]>(() => [-0.5, bars.value.length - 0.5])

const frame = ref<HTMLElement | null>(null)
const { width } = useElementSize(frame)

/** As many dates as fit side by side, at even steps. */
const xTicks = computed(() => {
  const room = Math.max(2, Math.floor((width.value || 600) / 72))
  const step = Math.max(1, Math.ceil(bars.value.length / room))
  return bars.value.map((_, i) => i).filter((i) => i % step === 0)
})
const xTickFormat = (i: number) => label(bars.value[i])
const yTickFormat = (value: number) => (Number.isInteger(value) ? formatCount(value) : '')

/** An element rather than markup, so no text in it can be read as HTML. */
function tooltip(bar: TrendBar): HTMLElement {
  const box = document.createElement('div')
  box.className = 'space-y-1 text-xs'
  const title = document.createElement('p')
  title.className = 'font-medium'
  title.textContent = label(bar, true)
  box.append(title)
  for (const series of SERIES) {
    const row = document.createElement('p')
    row.className = 'flex items-center gap-1.5 tabular-nums'
    const dot = document.createElement('span')
    dot.className = `size-2.5 rounded-full ${series.dot}`
    row.append(dot, `${seriesLabel(series.key)}: ${formatCount(bar[series.key])}`)
    box.append(row)
  }
  return box
}

/** As one object: the wrapper passes these on by name and does not know `y-stacked`. */
const crosshair = { x, yStacked: y, template: tooltip, circleRadius: 0 }
</script>

<template>
  <Card>
    <CardHeader>
      <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div>
          <CardTitle as="h2">{{ t('admin.reporting.bookingsByMonth.title') }}</CardTitle>
          <CardDescription>{{ t('admin.reporting.bookingsByMonth.description') }}</CardDescription>
        </div>
        <div
          class="flex shrink-0 self-start overflow-hidden rounded-md border"
          role="group"
          :aria-label="t('admin.reporting.granularity.label')"
        >
          <Button
            v-for="(option, index) in GRANULARITIES"
            :key="option"
            variant="ghost"
            size="sm"
            class="h-9 rounded-none px-3 text-xs focus-visible:ring-inset sm:h-7"
            :class="[
              index > 0 && 'border-l',
              granularity === option && 'bg-accent text-accent-foreground',
            ]"
            :aria-pressed="granularity === option"
            :data-testid="`btn-trend-${option}`"
            @click="granularity = option"
          >
            {{ t(`admin.reporting.granularity.${option}`) }}
          </Button>
        </div>
      </div>
    </CardHeader>
    <CardContent class="relative px-2 sm:px-6">
      <div ref="frame" class="bookings-trend h-[250px] w-full" aria-hidden="true">
        <VisXYContainer :data="bars" :height="250" :x-domain="xDomain" :duration="0">
          <VisStackedBar
            :x="x"
            :y="y"
            :color="barColor"
            :bar-padding="0.2"
            :bar-max-width="48"
            :rounded-corners="3"
            :duration="0"
          />
          <VisAxis
            type="x"
            :tick-values="xTicks"
            :tick-format="xTickFormat"
            :tick-line="false"
            :domain-line="false"
            :grid-line="false"
          />
          <VisAxis
            type="y"
            :tick-format="yTickFormat"
            :tick-line="false"
            :domain-line="false"
            :num-ticks="4"
          />
          <VisCrosshair v-bind="crosshair" />
          <VisTooltip />
        </VisXYContainer>
      </div>
      <div
        class="mt-2 flex items-center justify-center gap-4 text-xs text-muted-foreground"
        aria-hidden="true"
      >
        <span v-for="series in SERIES" :key="series.key" class="flex items-center gap-1.5">
          <span class="size-2.5 rounded-full" :class="series.dot" />
          {{ seriesLabel(series.key) }}
        </span>
      </div>
      <!-- The chart's numbers for whoever cannot see it. -->
      <div class="sr-only">
        <table data-testid="trend-table">
          <caption>
            {{
              t('admin.reporting.bookingsByMonth.title')
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ t(`admin.reporting.granularity.${granularity}`) }}</th>
              <th v-for="series in SERIES" :key="series.key" scope="col">
                {{ seriesLabel(series.key) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="bar in booked" :key="bar.key">
              <th scope="row">{{ label(bar, true) }}</th>
              <td>{{ formatCount(bar.confirmed) }}</td>
              <td>{{ formatCount(bar.cancelled) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </CardContent>
  </Card>
</template>

<style scoped>
/* The library's own greys know nothing of the event's tones. */
.bookings-trend {
  --vis-axis-tick-label-color: var(--color-muted-foreground);
  --vis-axis-grid-color: var(--color-border);
  --vis-crosshair-line-stroke-color: var(--color-muted-foreground);
  --vis-tooltip-background-color: var(--color-popover);
  --vis-tooltip-text-color: var(--color-popover-foreground);
  --vis-tooltip-border-color: var(--color-border);
  --vis-tooltip-padding: 8px 12px;
}
</style>
