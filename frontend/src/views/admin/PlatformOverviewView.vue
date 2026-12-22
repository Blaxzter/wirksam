<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useFormatters } from '@/composables/useFormatters'

import Button from '@/components/ui/button/Button.vue'
import { Skeleton } from '@/components/ui/skeleton'

import ActivityItemText from '@/components/admin/platform/ActivityItemText.vue'
import OverviewAttention from '@/components/admin/platform/OverviewAttention.vue'
import OverviewKpis from '@/components/admin/platform/OverviewKpis.vue'
import OverviewSystem from '@/components/admin/platform/OverviewSystem.vue'
import WeeklySignupsChart from '@/components/admin/platform/WeeklySignupsChart.vue'

import type { AdminOverview } from '@/client/types.gen'
import { feedTime } from '@/lib/admin-platform'

/**
 * The superadmin's platform overview (`/admin`): key figures for the last 7,
 * 30 or 90 days, what needs attention, new accounts per week, the newest feed
 * items and how the deployment is set up. Switching the period keeps the old
 * numbers on screen, dimmed, until the new ones arrive.
 */
const PERIODS = [7, 30, 90] as const
type Period = (typeof PERIODS)[number]

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const { get } = useAuthenticatedClient()
const { hour12 } = useFormatters()

function periodFrom(value: unknown): Period {
  const n = Number(Array.isArray(value) ? value[0] : value)
  return (PERIODS as readonly number[]).includes(n) ? (n as Period) : 7
}

const days = ref<Period>(periodFrom(route.query.days))
const overview = ref<AdminOverview | null>(null)
const loading = ref(false)
const failed = ref(false)
const now = ref(new Date())

/** Only the newest request may write: a slow 7-day answer must not overwrite a 30-day one. */
let latest = 0

async function load() {
  const request = ++latest
  loading.value = true
  failed.value = false
  try {
    const response = await get<{ data: AdminOverview }>({
      url: '/admin/overview',
      query: { days: days.value },
    })
    if (request !== latest) return
    overview.value = response.data
    now.value = new Date()
  } catch {
    if (request !== latest) return
    failed.value = true
  } finally {
    if (request === latest) loading.value = false
  }
}

function pick(period: Period) {
  if (period === days.value) return
  days.value = period
  const query = { ...route.query }
  if (period === 7) delete query.days
  else query.days = String(period)
  void router.replace({ query })
}

watch(days, load)
watch(
  () => route.query.days,
  (value) => {
    days.value = periodFrom(value)
  },
)

onMounted(load)

const refreshing = computed(() => loading.value && overview.value !== null)
/**
 * The figures on screen are for another period than the one picked: a switch
 * whose request failed. They stay dimmed next to the error until a retry
 * brings the right ones.
 */
const stale = computed(() => overview.value !== null && overview.value.days !== days.value)
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <h1 data-testid="page-heading" class="text-2xl font-bold sm:text-3xl">
        {{ t('adminPlatform.nav.overview') }}
      </h1>
      <div
        role="group"
        :aria-label="t('adminPlatform.overview.period.label')"
        class="inline-flex gap-0.5 rounded-lg bg-muted p-1"
        data-testid="overview-period"
      >
        <button
          v-for="period in PERIODS"
          :key="period"
          type="button"
          :aria-pressed="days === period"
          :data-testid="`overview-period-${period}`"
          class="min-h-9 rounded-md px-3.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          :class="
            days === period
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="pick(period)"
        >
          {{ t('adminPlatform.overview.period.days', { days: period }) }}
        </button>
      </div>
    </header>

    <div
      v-if="failed"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm"
      data-testid="overview-error"
    >
      <span>{{ t('adminPlatform.common.loadError') }}</span>
      <Button size="sm" variant="outline" @click="load">
        {{ t('adminPlatform.common.retry') }}
      </Button>
    </div>

    <!-- First load: the shape of the page, without numbers. -->
    <div v-if="!overview && !failed" class="space-y-6" data-testid="overview-loading">
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Skeleton v-for="i in 6" :key="i" class="h-28 rounded-xl" />
      </div>
      <div class="grid gap-4 lg:grid-cols-2">
        <Skeleton class="h-72 rounded-xl" />
        <Skeleton class="h-72 rounded-xl" />
      </div>
    </div>

    <div
      v-if="overview"
      class="space-y-6 transition-opacity"
      :class="refreshing || stale ? 'opacity-60' : undefined"
      :aria-busy="refreshing"
      data-testid="overview-content"
    >
      <OverviewKpis :kpis="overview.kpis" :days="overview.days" />

      <div class="grid items-start gap-4 lg:grid-cols-2">
        <OverviewAttention :attention="overview.attention" :now="now" />
        <WeeklySignupsChart :weeks="overview.weekly_signups" />
      </div>

      <div class="grid items-start gap-4 lg:grid-cols-2">
        <section
          aria-labelledby="overview-recent-heading"
          class="rounded-xl border bg-card p-5 text-card-foreground shadow-sm"
          data-testid="overview-recent"
        >
          <div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id="overview-recent-heading" class="text-lg font-semibold">
              {{ t('adminPlatform.overview.recent.title') }}
            </h2>
            <RouterLink
              :to="{ name: 'admin-activity' }"
              class="text-sm font-semibold text-primary underline-offset-4 hover:underline"
              data-testid="overview-recent-all"
            >
              {{ t('adminPlatform.overview.recent.all') }}
            </RouterLink>
          </div>
          <p
            v-if="overview.recent_activity.length === 0"
            class="border-t pt-3 text-sm text-muted-foreground"
          >
            {{ t('adminPlatform.overview.recent.empty') }}
          </p>
          <ul v-else>
            <li
              v-for="(item, i) in overview.recent_activity"
              :key="`${item.kind}-${item.ts}-${i}`"
              class="flex gap-3 border-t py-2.5 text-sm"
              data-testid="overview-recent-item"
            >
              <span class="w-16 flex-none whitespace-nowrap text-muted-foreground tabular-nums">
                {{ feedTime(item.ts, now, t, locale, hour12) }}
              </span>
              <ActivityItemText :item="item" class="min-w-0 break-words" />
            </li>
          </ul>
        </section>

        <OverviewSystem :system="overview.system" />
      </div>
    </div>
  </div>
</template>
