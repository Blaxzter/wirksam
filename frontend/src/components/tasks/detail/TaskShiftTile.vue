<script setup lang="ts">
import { computed } from 'vue'

import { CalendarX2, Check, Expand, Lock, Trash2 } from '@lucide/vue'
import { createReusableTemplate } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import HintTooltip from '@/components/utils/HintTooltip.vue'

import type { ShiftRead } from '@/client/types.gen'
import { firstNamesPreview } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * One shift on the task page: its time, a bar of how full it is and a badge
 * saying so in words ("Full", "Nobody yet", "2 free"), or that it is over.
 *
 * The whole tile is one button (`select`): the page decides what that does,
 * booking for a volunteer or opening the shift for whoever runs the task. A
 * delete button for those who may change the shifts, or a details button for
 * everyone else, sit on top of it rather than inside it, so no button is
 * nested in another.
 *
 * `compact` is the phone tile of the two-column grid: the badge moves under
 * the bar and carries the count ("2 of 3") itself, with the icon beside it.
 *
 * When the page loaded the shifts with their bookers, the tile also says who
 * is on it in first names ("2 of 3 · Tomas, Adaeze"; on a phone a line under
 * the badge), cut off with "+2" for the rest.
 */
const props = defineProps<{
  shift: ShiftRead
  /** The viewer has booked it. */
  mine?: boolean
  /** A booking or cancellation for it is on the way. */
  busy?: boolean
  /** The viewer runs the task: the tile opens the shift instead of booking it. */
  manage?: boolean
  /** It has ended, so the badge says that instead of how full it was. */
  over?: boolean
  /** Why it can't be booked any more (over, or a voucher shift under way), or null. */
  note?: string | null
  /** Show the delete button: the viewer may change the task's shifts. */
  canDelete?: boolean
  /** Where or what, when the task's shifts differ in that ("Bar · Hall 2"). */
  meta?: string | null
  compact?: boolean
}>()

const emit = defineEmits<{
  select: []
  details: []
  delete: []
}>()

const { t } = useI18n()
/** Beside the time on a wide tile, beside the badge on a phone's. */
const [DefineStateIcon, StateIcon] = createReusableTemplate()
const { formatDateLabel, formatTime, formatTimeRange } = useFormatters()

const taken = computed(() => props.shift.current_bookings ?? 0)
const capacity = computed(() => props.shift.max_bookings ?? 1)
const full = computed(() => taken.value >= capacity.value)
const fill = computed(() =>
  capacity.value > 0 ? Math.min(100, Math.round((taken.value / capacity.value) * 100)) : 0,
)

const time = computed(
  () => formatTimeRange(props.shift.start_time, props.shift.end_time) || props.shift.title,
)

/**
 * The time in the pieces a narrow tile may break between: "10:00 AM –" and
 * "11:30 AM", never "11:30" and "AM".
 */
const timeParts = computed(() => {
  const { start_time: start, end_time: end } = props.shift
  if (!start || !end) return [time.value]
  return [`${formatTime(start)} –`, formatTime(end)]
})

/** "Wed, Dec 23, 14:00 – 17:00": tells apart what would be the same button each day. */
const when = computed(() => `${formatDateLabel(props.shift.date)}, ${time.value}`)

const countText = computed(() =>
  t('duties.tasks.detail.tileTaken', { taken: taken.value, max: capacity.value }),
)

/**
 * Who is on it, in first names: "Tomas, Adaeze" and "+2" for the rest. Only
 * when the page asked for the names (`shift.bookers`), which the server sends
 * to whoever may open the shift's roster anyway. A phone tile has room for two.
 */
const who = computed(() => {
  const bookers = props.shift.bookers
  if (!bookers) return null
  const { shown, more } = firstNamesPreview(
    bookers.map((b) => b.name),
    props.compact ? 2 : 3,
  )
  return { names: shown.join(', '), more }
})

/**
 * The names as a screen reader says them: "Tomas, Adaeze and 2 more". Without
 * a single name to say, the count before it says it all.
 */
const whoLabel = computed(() => {
  const w = who.value
  if (!w?.names) return null
  if (!w.more) return w.names
  return t('duties.tasks.detail.tileMoreLabel', { names: w.names, n: w.more }, w.more)
})

/** "still free" after "0 of 3" on a wide tile, unless it can't be booked any more. */
const stillFree = computed(
  () => !!props.shift.bookers && taken.value === 0 && !props.note && !full.value,
)

const badge = computed(() => {
  if (props.over) {
    const over = t('duties.tasks.quickView.over')
    return {
      text: props.compact ? `${over} · ${countText.value}` : over,
      tone: 'bg-muted text-muted-foreground',
    }
  }
  if (full.value) {
    return {
      text: t('duties.tasks.detail.tileFull'),
      tone: inert.value ? 'bg-muted text-muted-foreground' : 'bg-primary/12 text-primary',
    }
  }
  if (taken.value === 0) {
    // Amber asks for people; a shift that is over or under way can't take
    // any more, so it says so in grey like its other words.
    return {
      text: t('duties.tasks.detail.tileNobody'),
      tone: props.note ? 'bg-muted text-muted-foreground' : 'bg-warning/12 text-warning',
    }
  }
  return {
    // On a phone the badge is the only place the count is written.
    text: props.compact
      ? countText.value
      : t('duties.tasks.detail.tileFree', { n: capacity.value - taken.value }),
    tone: 'bg-muted text-muted-foreground',
  }
})

const locked = computed(() => !props.mine && !!props.shift.locked_by_team)
const clashes = computed(() => !props.mine && !!props.shift.collides_with_my_booking)

/** Why the tile looks greyed out, for the hint and the button's name. */
const hint = computed<string | null>(() => {
  if (props.mine) return null
  if (props.note) return props.note
  if (locked.value) return t('teamLocks.gate.lockedShift', { name: props.shift.team_name })
  if (clashes.value) return t('duties.shifts.detail.clashesWithMine')
  return null
})

const label = computed(() =>
  [
    when.value,
    countText.value,
    whoLabel.value,
    props.mine ? t('duties.tasks.detail.booked') : null,
    // For any other shift the hint says so.
    props.mine && props.over ? t('duties.tasks.quickView.over') : null,
    hint.value,
  ]
    .filter(Boolean)
    .join(', '),
)

/** A volunteer can do nothing with a full shift they are not on. */
const inert = computed(() => !props.manage && !props.mine && full.value)

const tileClass = computed(() =>
  cn(
    'group relative flex min-w-0 flex-col rounded-xl border bg-card text-card-foreground transition-colors select-none',
    props.compact ? 'gap-2 p-3' : 'gap-2.5 p-3.5',
    props.mine
      ? 'border-primary bg-primary/5 ring-1 ring-primary'
      : inert.value
        ? 'border-transparent bg-muted/60 text-muted-foreground'
        : props.note
          ? 'bg-muted/40 text-muted-foreground shadow-none'
          : locked.value
            ? 'border-dashed bg-muted/40 text-muted-foreground'
            : // Whoever runs the task plans the shift for others: that it clashes
              // with one of their own is a small hint, not a warning about it.
              clashes.value && !props.manage
              ? 'border-dashed border-destructive/50'
              : 'hover:border-primary/50',
    props.busy && 'pointer-events-none opacity-60',
  ),
)
</script>

<template>
  <div :data-testid="`shift-card-${shift.id}`" :class="tileClass">
    <!-- The tile's own action, stretched over all of it -->
    <HintTooltip :label="hint">
      <button
        type="button"
        class="absolute inset-0 z-[1] rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        :class="inert ? 'cursor-not-allowed' : 'cursor-pointer'"
        :aria-label="label"
        :aria-disabled="inert || undefined"
        :aria-busy="busy || undefined"
        @click="emit('select')"
      />
    </HintTooltip>

    <DefineStateIcon>
      <Check v-if="mine" class="size-4 shrink-0 text-primary" aria-hidden="true" />
      <CalendarX2
        v-else-if="clashes"
        class="size-4 shrink-0"
        :class="manage ? 'text-muted-foreground' : 'text-destructive'"
        aria-hidden="true"
        :data-testid="`shift-clash-${shift.id}`"
      />
      <Lock
        v-else-if="locked"
        class="size-3.5 shrink-0 text-muted-foreground"
        aria-hidden="true"
        :data-testid="`shift-team-locked-${shift.id}`"
      />
    </DefineStateIcon>

    <div
      class="flex min-w-0 items-start justify-between gap-2"
      :class="compact ? '' : 'flex-wrap gap-y-1.5'"
    >
      <!-- Wraps between the two times rather than cuts off: "10:00 AM – 11:30 AM"
           is long for a tile, and the badge then goes below it. -->
      <span class="flex min-w-0 items-center gap-1.5">
        <span
          class="min-w-0 leading-snug font-bold break-words tabular-nums"
          :class="compact ? 'text-[15px]' : 'text-base'"
        >
          <template v-for="(part, i) in timeParts" :key="i">
            {{ i > 0 ? ' ' : ''
            }}<span :class="timeParts.length > 1 ? 'whitespace-nowrap' : ''">{{ part }}</span>
          </template>
        </span>
        <StateIcon v-if="!compact" />
      </span>
      <span
        v-if="!compact"
        class="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold"
        :class="badge.tone"
      >
        {{ badge.text }}
      </span>
      <template v-else>
        <HintTooltip v-if="canDelete" :label="t('duties.shifts.delete')">
          <button
            type="button"
            class="relative z-[2] -my-2.5 -mr-2.5 flex size-11 shrink-0 items-center justify-center rounded-lg text-destructive outline-none hover:bg-destructive/10 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            :aria-label="t('duties.shifts.deleteNamed', { when })"
            @click.stop="emit('delete')"
          >
            <Trash2 class="size-4" aria-hidden="true" />
          </button>
        </HintTooltip>
        <button
          v-else-if="!manage"
          type="button"
          class="relative z-[2] -my-2.5 -mr-2.5 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
          :aria-label="t('duties.shifts.detail.openDetailsNamed', { when })"
          @click.stop="emit('details')"
        >
          <Expand class="size-4" aria-hidden="true" />
        </button>
      </template>
    </div>

    <p v-if="meta" class="-mt-1 truncate text-xs text-muted-foreground">{{ meta }}</p>

    <span
      aria-hidden="true"
      class="block shrink-0 overflow-hidden rounded-full bg-muted"
      :class="compact ? 'h-[5px]' : 'h-1.5'"
    >
      <span
        class="block h-full rounded-full"
        :class="full ? 'bg-primary' : 'bg-staff-partial'"
        :style="{ width: `${fill}%` }"
      />
    </span>

    <template v-if="compact">
      <!-- The state's icon down here, so the time keeps the first line to itself -->
      <span class="flex items-center gap-1.5">
        <span class="rounded-full px-2 py-px text-xs font-bold" :class="badge.tone">
          {{ badge.text }}
        </span>
        <StateIcon />
      </span>
      <!-- The names cut off in the narrow tile; "+2" always stays in view -->
      <p
        v-if="who && (who.names || who.more)"
        class="-mt-0.5 flex min-w-0 text-xs text-muted-foreground"
        :data-testid="`shift-who-${shift.id}`"
      >
        <span class="truncate">{{ who.names }}</span>
        <span v-if="who.more" class="shrink-0 whitespace-pre">
          {{ `${who.names ? ' ' : ''}+${who.more}` }}
        </span>
      </p>
    </template>
    <div v-else class="flex min-h-6 items-center justify-between gap-2">
      <!-- "2 of 3 · Tomas, Adaeze +1": the count and "+1" never cut off -->
      <span
        class="flex min-w-0 text-[13px] text-muted-foreground"
        :data-testid="`shift-who-${shift.id}`"
      >
        <span class="shrink-0">{{ countText }}</span>
        <template v-if="who && (who.names || who.more)">
          <span class="shrink-0 whitespace-pre">{{ ' · ' }}</span>
          <span class="truncate">{{ who.names }}</span>
          <span v-if="who.more" class="shrink-0 whitespace-pre">
            {{ `${who.names ? ' ' : ''}+${who.more}` }}
          </span>
        </template>
        <span v-else-if="stillFree" class="overflow-hidden text-ellipsis whitespace-pre">
          {{ ` · ${t('duties.tasks.detail.tileStillFree')}` }}
        </span>
      </span>
      <HintTooltip v-if="canDelete" :label="t('duties.shifts.delete')">
        <button
          type="button"
          class="relative z-[2] -my-1.5 -mr-1.5 flex size-8 shrink-0 items-center justify-center rounded-md text-destructive outline-none hover:bg-destructive/10 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          :aria-label="t('duties.shifts.deleteNamed', { when })"
          @click.stop="emit('delete')"
        >
          <Trash2 class="size-4" aria-hidden="true" />
        </button>
      </HintTooltip>
      <HintTooltip v-else-if="!manage" :label="t('duties.shifts.detail.openDetails')">
        <button
          type="button"
          class="relative z-[2] -my-1.5 -mr-1.5 flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none group-hover:opacity-100 hover:bg-muted focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          :aria-label="t('duties.shifts.detail.openDetailsNamed', { when })"
          @click.stop="emit('details')"
        >
          <Expand class="size-4" aria-hidden="true" />
        </button>
      </HintTooltip>
    </div>
  </div>
</template>
