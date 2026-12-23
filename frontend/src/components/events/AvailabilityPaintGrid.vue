<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'

import { MousePointerClick } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import HintTooltip from '@/components/utils/HintTooltip.vue'
import ScrollRow from '@/components/utils/ScrollRow.vue'

import { addDays, cellKey, columnCount, formatHour, localIsoDate } from '@/lib/availability-grid'

/**
 * Days as columns, hours as rows, one button per hour.
 *
 * A mouse paints from the press on. A finger scrolls first of all, since the
 * grid fills a phone's screen: a tap toggles one hour, and only holding an hour
 * for a moment turns the gesture into painting. With the keyboard the grid is
 * one tab stop, the arrow keys move inside it and space toggles.
 */
const props = defineProps<{
  days: Date[]
  hours: number[]
  modelValue: Set<string>
}>()

const emit = defineEmits<{
  'update:modelValue': [value: Set<string>]
}>()

defineSlots<{
  /** Beside the hint on how to paint. */
  actions?: () => unknown
}>()

const { t, locale } = useI18n()
const { formatDateLabel } = useFormatters()
const keysHintId = useId()

/** The row where a column passes midnight into the next morning (not its first row). */
const midnightRow = (i: number, h: number) => i > 0 && h === 0

/** How long a finger rests on an hour before it paints instead of scrolling. */
const HOLD_MS = 350
/** A finger that moved this far in the meantime is scrolling. */
const HOLD_SLOP_PX = 10

interface PaintState {
  adding: boolean
  pointerId: number
  // Accumulator mirrors the v-model set during the gesture, so consecutive
  // pointermove events don't overwrite each other when they fire faster than
  // Vue's reactivity flush (synchronous bursts).
  buffer: Set<string>
}
const paintRef = ref<PaintState | null>(null)
const lastTouchedRef = ref<string | null>(null)

// Mirror of the latest set we've handled locally — kept in sync with v-model
// but updated synchronously on emit so that consecutive paint strokes don't
// read stale prop values before Vue's reactivity has flushed.
let liveSet = new Set(props.modelValue)
watch(
  () => props.modelValue,
  (v) => {
    liveSet = new Set(v)
  },
)

const dayCount = (di: number): number => columnCount(props.modelValue, di, props.hours)

interface Cell {
  di: number
  h: number
}

function commitToggle({ di, h }: Cell, adding: boolean) {
  const k = cellKey(di, h)
  const target = paintRef.value?.buffer ?? new Set(liveSet)
  if (adding) target.add(k)
  else target.delete(k)
  liveSet = new Set(target)
  emit('update:modelValue', new Set(target))
}

function cellOf(target: EventTarget | null): Cell | null {
  const cell = (target as Element | null)?.closest<HTMLElement>('[data-cell]')
  return cell ? { di: Number(cell.dataset.day), h: Number(cell.dataset.hour) } : null
}

const gridEl = useTemplateRef<HTMLElement>('gridEl')

/** The browser follows every press with a click, which a stroke has already answered. */
let strokeAnswered = false
let hold: { timer: number; pointerId: number; x: number; y: number } | null = null

function cancelHold() {
  if (hold) window.clearTimeout(hold.timer)
  hold = null
}
onBeforeUnmount(cancelHold)

function startStroke(cell: Cell, pointerId: number) {
  try {
    gridEl.value?.setPointerCapture?.(pointerId)
  } catch {
    // No active pointer (e.g. synthesized events) — capture isn't required.
  }
  strokeAnswered = true
  const k = cellKey(cell.di, cell.h)
  const adding = !liveSet.has(k)
  paintRef.value = { adding, pointerId, buffer: new Set(liveSet) }
  lastTouchedRef.value = k
  commitToggle(cell, adding)
}

function onPointerDown(e: PointerEvent) {
  strokeAnswered = false
  cancelHold()
  const cell = cellOf(e.target)
  if (!cell) return
  active.value = cell

  if (e.pointerType === 'touch' || e.pointerType === 'pen') {
    const { pointerId, clientX: x, clientY: y } = e
    const timer = window.setTimeout(() => {
      hold = null
      navigator.vibrate?.(15)
      startStroke(cell, pointerId)
    }, HOLD_MS)
    hold = { timer, pointerId, x, y }
    return
  }

  if (e.button > 0) return
  e.preventDefault()
  startStroke(cell, e.pointerId)
}

function onPointerMove(e: PointerEvent) {
  if (hold?.pointerId === e.pointerId) {
    if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_SLOP_PX) cancelHold()
    return
  }
  if (paintRef.value?.pointerId !== e.pointerId) return
  const cell = cellOf(document.elementFromPoint(e.clientX, e.clientY))
  if (!cell) return
  const k = cellKey(cell.di, cell.h)
  if (lastTouchedRef.value === k) return
  lastTouchedRef.value = k
  commitToggle(cell, paintRef.value.adding)
}

function onPointerUp(e: PointerEvent) {
  if (hold?.pointerId === e.pointerId) cancelHold()
  if (paintRef.value?.pointerId !== e.pointerId) return
  try {
    gridEl.value?.releasePointerCapture?.(e.pointerId)
  } catch {
    // Pointer wasn't captured — nothing to release.
  }
  paintRef.value = null
  lastTouchedRef.value = null
}

/** A tap, the space bar, or a screen reader's press. The last two have no `detail`. */
function onClick(e: MouseEvent) {
  const cell = cellOf(e.target)
  if (!cell || (strokeAnswered && e.detail !== 0)) return
  active.value = cell
  commitToggle(cell, !liveSet.has(cellKey(cell.di, cell.h)))
}

// While a finger paints, the page must not scroll with it. Vue would add this
// listener as passive on some browsers, where preventDefault does nothing.
useEventListener(
  gridEl,
  'touchmove',
  (e: TouchEvent) => {
    if (paintRef.value) e.preventDefault()
  },
  { passive: false },
)

/** Holding an hour paints, so it must not open the browser's own menu as well. */
function onContextMenu(e: Event) {
  if (hold || paintRef.value) e.preventDefault()
}

// ── Keyboard ────────────────────────────────────────────────────────────────

/** The one hour Tab reaches; the arrow keys move it. */
const active = ref<Cell | null>(null)
const activeKey = computed(() => {
  const { di, h } = active.value ?? {}
  const there = di !== undefined && di < props.days.length && props.hours.includes(h!)
  return there ? cellKey(di, h!) : cellKey(0, props.hours[0] ?? 0)
})

const STEPS: Record<string, [days: number, rows: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

function onKeydown(e: KeyboardEvent) {
  const step = STEPS[e.key]
  const cell = step && cellOf(e.target)
  if (!cell) return
  e.preventDefault()
  const di = cell.di + step[0]
  const h = props.hours[props.hours.indexOf(cell.h) + step[1]]
  if (di < 0 || di >= props.days.length || h === undefined) return
  active.value = { di, h }
  gridEl.value
    ?.querySelector<HTMLElement>(`[data-cell][data-day="${di}"][data-hour="${h}"]`)
    ?.focus()
}

function toggleDay(di: number) {
  const next = new Set(liveSet)
  const allOn = props.hours.every((h) => next.has(cellKey(di, h)))
  for (const h of props.hours) {
    if (allOn) next.delete(cellKey(di, h))
    else next.add(cellKey(di, h))
  }
  liveSet = new Set(next)
  emit('update:modelValue', next)
}

// ── Labels, once per day rather than once per hour and render ───────────────

const columns = computed(() =>
  props.days.map((d) => {
    const iso = localIsoDate(d)
    const label = (date: string) =>
      formatDateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' })
    return {
      date: d,
      short: d.toLocaleDateString(locale.value, { weekday: 'short' }),
      narrow: d.toLocaleDateString(locale.value, { weekday: 'narrow' }),
      label: label(iso),
      nextLabel: label(addDays(iso, 1)),
    }
  }),
)

/** "Wed, Dec 23, 14:00"; the hours after midnight belong to the next date. */
function cellLabel(column: (typeof columns.value)[number], h: number): string {
  return `${h < props.hours[0] ? column.nextLabel : column.label}, ${formatHour(h)}`
}

function dayPressed(di: number): boolean | 'mixed' {
  const count = dayCount(di)
  return count === props.hours.length ? true : count > 0 ? 'mixed' : false
}
</script>

<template>
  <div>
    <div class="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div class="text-muted-foreground flex min-w-0 items-start gap-1.5 text-xs">
        <MousePointerClick class="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <span class="pointer-coarse:hidden">{{ t('duties.availability.paintHint') }}</span>
        <span class="hidden pointer-coarse:inline">
          {{ t('duties.availability.paintHintTouch') }}
        </span>
      </div>
      <slot name="actions" />
    </div>

    <span :id="keysHintId" class="sr-only">{{ t('duties.availability.gridKeys') }}</span>
    <div
      ref="gridEl"
      class="flex select-none gap-0 [-webkit-touch-callout:none]"
      role="group"
      :aria-label="t('duties.availability.gridLabel')"
      :aria-describedby="keysHintId"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @contextmenu="onContextMenu"
      @click="onClick"
      @keydown="onKeydown"
    >
      <!-- Hour gutter; each cell's own name says the hour -->
      <div class="w-9 shrink-0 pt-11 sm:w-11 sm:pt-[36px]" aria-hidden="true">
        <div
          v-for="(h, i) in hours"
          :key="h"
          class="text-muted-foreground flex h-[38px] items-start justify-end pr-1.5 text-[11px] font-medium sm:h-[26px] sm:pr-2"
          :class="
            midnightRow(i, h)
              ? 'border-foreground/40 mt-1 border-t font-semibold text-foreground'
              : i > 0 && h % 3 === 0
                ? 'border-border/50 border-t border-dashed'
                : ''
          "
        >
          <span v-if="h % 2 === 0 || midnightRow(i, h)">
            {{ String(h).padStart(2, '0') }}<span class="hidden sm:inline">:00</span>
          </span>
        </div>
      </div>

      <!-- Day columns: scroll on mobile, fluid on desktop. -->
      <ScrollRow class="flex-1" content-class="gap-1 sm:gap-1.5">
        <div
          v-for="(column, di) in columns"
          :key="di"
          class="flex min-w-11 shrink-0 flex-col sm:min-w-0 sm:flex-1 sm:shrink"
        >
          <HintTooltip :label="column.label">
            <button
              type="button"
              :aria-label="`${column.label}, ${t('duties.availability.wholeDay')}`"
              :aria-pressed="dayPressed(di)"
              class="focus-visible:ring-ring/50 mb-1 flex h-10 flex-col items-center justify-center gap-0.5 rounded-md border px-1 text-center outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset sm:h-8"
              :class="
                dayCount(di) === hours.length
                  ? 'border-primary bg-primary text-primary-foreground'
                  : dayCount(di) > 0
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-background text-muted-foreground hover:border-primary/40'
              "
              @click="toggleDay(di)"
            >
              <span class="text-[11px] leading-none font-semibold uppercase">
                <span class="hidden sm:inline">{{ column.short }}</span>
                <span class="sm:hidden">{{ column.narrow }}</span>
              </span>
              <span class="text-[13px] font-semibold leading-none sm:text-[12px]">
                {{ column.date.getDate() }}
              </span>
            </button>
          </HintTooltip>

          <button
            v-for="(h, i) in hours"
            :key="h"
            type="button"
            data-cell
            :data-day="di"
            :data-hour="h"
            :tabindex="cellKey(di, h) === activeKey ? 0 : -1"
            :aria-label="cellLabel(column, h)"
            :aria-pressed="modelValue.has(cellKey(di, h))"
            class="focus-visible:ring-foreground mb-0.5 block h-9 w-full shrink-0 cursor-pointer touch-pan-x touch-pan-y rounded-sm border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset sm:h-6"
            :class="[
              modelValue.has(cellKey(di, h))
                ? 'border-primary bg-primary'
                : 'border-border/60 bg-background hover:border-primary/40',
              midnightRow(i, h) ? 'mt-1' : '',
            ]"
          />

          <div
            class="mt-1 text-center text-[11px] font-semibold"
            :class="dayCount(di) > 0 ? 'text-primary' : 'text-muted-foreground'"
          >
            {{ dayCount(di) > 0 ? `${dayCount(di)}h` : '–' }}
          </div>
        </div>
      </ScrollRow>
    </div>
  </div>
</template>
