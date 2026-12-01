<script setup lang="ts">
import { computed } from 'vue'

import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'

import HintTooltip from '@/components/utils/HintTooltip.vue'

import type { UserAvailabilityWithUser } from '@/client/types.gen'
import {
  type AvailabilitySource,
  columnCount,
  heatLevel,
  localIsoDate,
  sourceCells,
} from '@/lib/availability-grid'
import type { ColumnNeed } from '@/lib/staffing'

const props = defineProps<{
  days: Date[]
  /** The hour rows the grid shows; heat is the share of them a member is free. */
  hours: number[]
  members: UserAvailabilityWithUser[]
  /** Where each column's 24 hours start (see `gridAnchor`). */
  anchor?: number
  currentUserId?: string | null
  /** Your own row from what you are editing, saved or not. */
  selfSource?: AvailabilitySource | null
  /** Demand per column (`needsByColumn`): a row of open places above the people. */
  needs?: Map<number, ColumnNeed> | null
}>()

const { t, locale } = useI18n()
const { formatDateLabel } = useFormatters()

const dayKeys = computed(() => props.days.map(localIsoDate))

// The cells each member is free in, once per change rather than per cell.
const memberCells = computed(() => {
  const out = new Map<string, Set<string>>()
  for (const m of props.members) {
    const source = m.user_id === props.currentUserId && props.selfSource ? props.selfSource : m
    out.set(m.id, sourceCells(source, dayKeys.value, props.anchor ?? 0))
  }
  return out
})

// Returns a 0..3 heat level for member×day.
function heatFor(m: UserAvailabilityWithUser, di: number): number {
  const cells = memberCells.value.get(m.id)
  if (!cells) return 0
  return heatLevel(columnCount(cells, di, props.hours), props.hours.length)
}

const heatStyles = ['bg-muted', 'bg-primary/15', 'bg-primary/45', 'bg-primary/80']

const hasNeeds = computed(() => !!props.needs && props.needs.size > 0)

function needClass(di: number): string {
  const need = props.needs?.get(di)
  if (!need) return 'bg-muted/50'
  return need.short ? 'bg-destructive/70' : 'bg-primary/30'
}

function needLabel(di: number): string {
  const need = props.needs?.get(di)
  const day = formatDateLabel(dayKeys.value[di])
  if (!need) return `${day} · ${t('duties.availability.needs.none')}`
  return `${day} · ${t('duties.availability.needs.worst', {
    time: need.worst.start.slice(11, 16),
    needed: need.worst.needed,
    available: need.worst.available,
  })}`
}

const sortedMembers = computed(() => {
  const me = props.members.find((m) => m.user_id === props.currentUserId)
  const others = props.members.filter((m) => m.user_id !== props.currentUserId)
  return me ? [me, ...others] : others
})

function memberInitials(m: UserAvailabilityWithUser): string {
  const name = m.user_full_name ?? m.user_email ?? '?'
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

function memberDisplayShort(m: UserAvailabilityWithUser): string {
  const name = m.user_full_name ?? m.user_email ?? '?'
  const parts = name.split(/\s+/)
  if (parts.length === 1) return parts[0]
  return `${parts[0]} ${parts[1][0]}.`
}
</script>

<template>
  <div class="space-y-3">
    <!-- Day header row -->
    <div class="hidden sm:flex" :style="{ paddingLeft: '200px' }">
      <div
        v-for="(d, i) in days"
        :key="i"
        class="text-muted-foreground flex-1 text-center text-[10px] font-medium"
      >
        <div class="uppercase tracking-wider">
          {{ d.toLocaleDateString(locale, { weekday: 'short' }) }}
        </div>
        <div class="text-foreground text-[13px] font-semibold">{{ d.getDate() }}</div>
      </div>
    </div>

    <!-- Day header row (mobile) -->
    <div class="flex pl-[88px] sm:hidden">
      <div
        v-for="(d, i) in days"
        :key="i"
        class="text-muted-foreground flex-1 text-center text-[8px] font-semibold"
      >
        {{ d.getDate() }}
      </div>
    </div>

    <!-- Demand: the tightest hour of each day, red where people are missing -->
    <div v-if="hasNeeds" class="flex items-center py-1" data-testid="heatmap-needs">
      <div class="hidden w-[200px] pr-3 sm:block">
        <div class="text-[13px] leading-tight font-semibold">
          {{ t('duties.availability.needs.title') }}
        </div>
        <div class="text-muted-foreground text-[10px]">
          {{ t('duties.availability.needs.hint') }}
        </div>
      </div>
      <div class="w-[88px] shrink-0 text-[11px] font-semibold sm:hidden">
        {{ t('duties.availability.needs.title') }}
      </div>
      <div class="flex flex-1 gap-0.5 sm:gap-1">
        <HintTooltip v-for="(d, di) in days" :key="di" :label="needLabel(di)">
          <div
            class="h-[18px] flex-1 rounded-sm sm:h-[22px]"
            :class="needClass(di)"
            :data-short="needs?.get(di)?.short || undefined"
          />
        </HintTooltip>
      </div>
    </div>

    <!-- Members -->
    <div class="space-y-1">
      <div
        v-for="m in sortedMembers"
        :key="m.id"
        class="flex items-center"
        :class="m.user_id === currentUserId ? 'bg-primary/10 -mx-1 rounded-md px-1 py-1' : 'py-1'"
      >
        <!-- desktop label -->
        <div class="hidden w-[200px] items-center gap-2.5 pr-3 sm:flex">
          <Avatar class="size-7 shrink-0">
            <AvatarImage v-if="false" src="" />
            <AvatarFallback class="bg-muted text-foreground text-[10px] font-semibold">
              {{ memberInitials(m) }}
            </AvatarFallback>
          </Avatar>
          <div class="min-w-0">
            <div
              class="truncate text-[13px] leading-tight"
              :class="m.user_id === currentUserId ? 'font-semibold' : 'font-medium'"
            >
              {{ m.user_full_name ?? m.user_email ?? '—' }}
              <span
                v-if="m.user_id === currentUserId"
                class="text-primary ml-1 text-[10px] font-semibold"
              >
                {{ t('duties.availability.youSuffix') }}
              </span>
            </div>
            <div class="text-muted-foreground truncate text-[10px]">
              {{ m.user_email ?? '' }}
            </div>
          </div>
        </div>

        <!-- mobile label -->
        <div class="flex w-[88px] shrink-0 items-center gap-1.5 sm:hidden">
          <Avatar class="size-5 shrink-0">
            <AvatarImage v-if="false" src="" />
            <AvatarFallback class="bg-muted text-foreground text-[9px] font-semibold">
              {{ memberInitials(m) }}
            </AvatarFallback>
          </Avatar>
          <span
            class="text-foreground truncate text-[11px]"
            :class="m.user_id === currentUserId ? 'font-semibold' : 'font-medium'"
          >
            {{ memberDisplayShort(m) }}
          </span>
        </div>

        <div class="flex flex-1 gap-0.5 sm:gap-1">
          <!-- Hover a cell to see its date. -->
          <HintTooltip v-for="(d, di) in days" :key="di" :label="formatDateLabel(dayKeys[di])">
            <div
              class="h-[18px] flex-1 rounded-sm sm:h-[22px]"
              :class="heatStyles[heatFor(m, di)]"
            />
          </HintTooltip>
        </div>
      </div>
    </div>

    <!-- Legend -->
    <div class="text-muted-foreground flex items-center justify-center gap-1.5 pt-1 text-[11px]">
      <span>{{ t('duties.availability.heatLegendLow') }}</span>
      <div v-for="(c, i) in heatStyles" :key="i" class="size-3 rounded-sm" :class="c" />
      <span>{{ t('duties.availability.heatLegendFull') }}</span>
    </div>
  </div>
</template>
