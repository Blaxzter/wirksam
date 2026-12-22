<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { Loader2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useFormatters } from '@/composables/useFormatters'

import ActivityItemText from '@/components/admin/platform/ActivityItemText.vue'
import Button from '@/components/ui/button/Button.vue'
import { Skeleton } from '@/components/ui/skeleton'

import type { ActivityItem, ActivityPage } from '@/client/types.gen'
import { clockTime, feedDayLabel } from '@/lib/admin-platform'
import { toastApiError } from '@/lib/api-errors'

/**
 * The platform feed (`GET /admin/activity`), by day: what happened lately,
 * rebuilt from the tables. A page always ends at a midnight, so a day never
 * splits; "Load older" asks for the page before `next_before`. When a page's
 * last day had more than fits, a note under it says so.
 */
const PAGE_SIZE = 30

const { t, locale } = useI18n()
const { get } = useAuthenticatedClient()
const { hour12 } = useFormatters()

interface LoadedPage {
  items: ActivityItem[]
  truncated: boolean
}

const pages = ref<LoadedPage[]>([])
const nextBefore = ref<string | null>(null)
const loading = ref(false)
const loadingMore = ref(false)
const failed = ref(false)
const now = ref(new Date())

interface DayGroup {
  day: string
  items: ActivityItem[]
  truncated: boolean
}

const days = computed<DayGroup[]>(() => {
  const groups: DayGroup[] = []
  for (const page of pages.value) {
    let last: DayGroup | undefined
    for (const item of page.items) {
      last = groups.find((g) => g.day === item.day)
      if (!last) {
        last = { day: item.day, items: [], truncated: false }
        groups.push(last)
      }
      last.items.push(item)
    }
    if (page.truncated && last) last.truncated = true
  }
  return groups
})

async function fetchPage(before: string | null): Promise<ActivityPage> {
  const response = await get<{ data: ActivityPage }>({
    url: '/admin/activity',
    query: { limit: PAGE_SIZE, ...(before ? { before } : {}) },
  })
  return response.data
}

async function load() {
  loading.value = true
  failed.value = false
  try {
    const page = await fetchPage(null)
    now.value = new Date()
    pages.value = [{ items: page.items, truncated: page.truncated ?? false }]
    nextBefore.value = page.next_before ?? null
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (!nextBefore.value || loadingMore.value) return
  loadingMore.value = true
  try {
    const page = await fetchPage(nextBefore.value)
    pages.value = [...pages.value, { items: page.items, truncated: page.truncated ?? false }]
    nextBefore.value = page.next_before ?? null
  } catch (error) {
    // What is on screen stays; the person can try again.
    toastApiError(error)
  } finally {
    loadingMore.value = false
  }
}

onMounted(load)
</script>

<template>
  <section
    id="platform-activity"
    aria-labelledby="platform-activity-heading"
    class="flex scroll-mt-20 flex-col rounded-xl border bg-card p-5 text-card-foreground shadow-sm"
    data-testid="activity-feed"
  >
    <div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 id="platform-activity-heading" tabindex="-1" class="text-xl font-semibold outline-none">
        {{ t('adminPlatform.activity.feed.title') }}
      </h2>
      <p class="text-sm text-muted-foreground">{{ t('adminPlatform.activity.feed.intro') }}</p>
    </div>

    <div v-if="loading && pages.length === 0" class="space-y-3 pt-2">
      <Skeleton v-for="i in 5" :key="i" class="h-6 w-full" />
    </div>

    <div
      v-else-if="failed"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm"
      data-testid="activity-feed-error"
    >
      <span>{{ t('adminPlatform.common.loadError') }}</span>
      <Button size="sm" variant="outline" @click="load">
        {{ t('adminPlatform.common.retry') }}
      </Button>
    </div>

    <p
      v-else-if="days.length === 0"
      class="border-t pt-3 text-sm text-muted-foreground"
      data-testid="activity-feed-empty"
    >
      {{ t('adminPlatform.activity.feed.empty') }}
    </p>

    <template v-else>
      <div v-for="group in days" :key="group.day" :data-testid="`activity-day-${group.day}`">
        <h3
          class="mt-3 mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          data-testid="activity-day-heading"
        >
          {{ feedDayLabel(group.day, now, t, locale) }}
        </h3>
        <ul>
          <li
            v-for="(item, i) in group.items"
            :key="`${item.kind}-${item.ts}-${i}`"
            class="flex flex-wrap gap-x-3 gap-y-0.5 border-t py-2.5 text-sm sm:flex-nowrap"
            data-testid="activity-item"
          >
            <span class="w-16 flex-none whitespace-nowrap text-muted-foreground tabular-nums">
              {{ clockTime(item.ts, locale, hour12) }}
            </span>
            <ActivityItemText :item="item" class="min-w-0 flex-1 break-words" />
            <span
              class="w-full pl-19 text-xs text-muted-foreground sm:w-auto sm:flex-none sm:pl-0"
              data-testid="activity-item-kind"
            >
              {{ t(`adminPlatform.activity.kinds.${item.kind}`) }}
            </span>
          </li>
        </ul>
        <p
          v-if="group.truncated"
          class="border-t pt-2 text-xs text-muted-foreground italic"
          data-testid="activity-day-truncated"
        >
          {{ t('adminPlatform.activity.feed.truncated') }}
        </p>
      </div>

      <Button
        v-if="nextBefore"
        variant="outline"
        class="mt-3 self-center"
        :disabled="loadingMore"
        data-testid="activity-load-more"
        @click="loadMore"
      >
        <Loader2 v-if="loadingMore" class="size-4 animate-spin" aria-hidden="true" />
        {{ t('adminPlatform.activity.feed.loadMore') }}
      </Button>
    </template>
  </section>
</template>
