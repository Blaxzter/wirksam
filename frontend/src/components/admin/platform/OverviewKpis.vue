<script setup lang="ts">
import { computed } from 'vue'

import { useI18n } from 'vue-i18n'

import type { AdminKpis, PeriodCount } from '@/client/types.gen'
import { type PeriodTrend, periodTrend } from '@/lib/admin-platform'

/**
 * The six key figures at the top of the platform overview: accounts, active
 * accounts, events running, bookings, list sign-ups and demo events. A trend
 * compares the chosen period with the one just before it; with nothing before
 * there is no percentage to give.
 */
const props = defineProps<{ kpis: AdminKpis; days: number }>()

const { t, locale } = useI18n()

interface Tile {
  key: string
  label: string
  value: string
  /** The bold part in front of the note: "+31", "+6 %", "of 25". */
  lead?: string
  leadTone?: 'up' | 'down' | 'flat'
  note: string
}

const number = (n: number) => new Intl.NumberFormat(locale.value).format(n)

function toneOf(trend: PeriodTrend): Tile['leadTone'] {
  return trend.value > 0 ? 'up' : trend.value < 0 ? 'down' : 'flat'
}

const comparedTo = computed(() =>
  props.days === 7
    ? t('adminPlatform.overview.kpis.vsPreviousWeek')
    : t('adminPlatform.overview.kpis.vsPreviousDays', { days: props.days }),
)

function trendTile(key: string, label: string, count: PeriodCount, note?: string): Tile {
  const trend = periodTrend(count.current, count.previous, locale.value)
  return {
    key,
    label,
    value: number(count.current),
    lead: trend?.label,
    leadTone: trend ? toneOf(trend) : undefined,
    note: note ?? (trend ? comparedTo.value : t('adminPlatform.overview.kpis.noComparison')),
  }
}

const tiles = computed<Tile[]>(() => {
  const k = props.kpis
  return [
    {
      key: 'accounts',
      label: t('adminPlatform.overview.kpis.accounts'),
      value: number(k.accounts_total),
      lead: `+${number(k.accounts_new.current)}`,
      leadTone: k.accounts_new.current > 0 ? 'up' : 'flat',
      note: t('adminPlatform.overview.kpis.accountsNew', { days: props.days }),
    },
    trendTile(
      'active',
      t('adminPlatform.overview.kpis.active'),
      k.active_accounts,
      t('adminPlatform.overview.kpis.activeNote'),
    ),
    {
      key: 'events',
      label: t('adminPlatform.overview.kpis.eventsRunning'),
      value: number(k.events_running),
      note: t(
        'adminPlatform.overview.kpis.eventsUpcoming',
        { count: number(k.events_upcoming) },
        k.events_upcoming,
      ),
    },
    trendTile('bookings', t('adminPlatform.overview.kpis.bookings'), k.bookings),
    trendTile('list-signups', t('adminPlatform.overview.kpis.listSignups'), k.list_signups),
    k.sandbox_enabled
      ? {
          key: 'sandboxes',
          label: t('adminPlatform.overview.kpis.sandboxes'),
          value: number(k.sandboxes_active),
          note: t('adminPlatform.overview.kpis.sandboxesOf', { max: number(k.sandboxes_max) }),
        }
      : {
          key: 'sandboxes',
          label: t('adminPlatform.overview.kpis.sandboxes'),
          value: '–',
          note: t('adminPlatform.overview.kpis.sandboxesOff'),
        },
  ]
})

const TONE: Record<NonNullable<Tile['leadTone']>, string> = {
  up: 'text-primary',
  down: 'text-destructive',
  flat: 'text-foreground',
}
</script>

<template>
  <section aria-labelledby="overview-kpis-heading" data-testid="overview-kpis">
    <h2 id="overview-kpis-heading" class="sr-only">
      {{ t('adminPlatform.overview.kpis.heading') }}
    </h2>
    <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      <li
        v-for="tile in tiles"
        :key="tile.key"
        :data-testid="`overview-kpi-${tile.key}`"
        class="flex min-w-0 flex-col gap-1.5 rounded-xl border bg-card p-4 text-card-foreground shadow-sm"
      >
        <span class="text-sm text-muted-foreground">{{ tile.label }}</span>
        <span class="text-2xl leading-tight font-bold tabular-nums sm:text-3xl">
          {{ tile.value }}
        </span>
        <span class="text-xs text-muted-foreground">
          <span
            v-if="tile.lead"
            class="font-semibold tabular-nums"
            :class="TONE[tile.leadTone ?? 'flat']"
            data-testid="overview-kpi-lead"
            >{{ tile.lead }}</span
          >
          {{ tile.note }}
        </span>
      </li>
    </ul>
  </section>
</template>
