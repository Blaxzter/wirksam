<script setup lang="ts">
import { nextTick } from 'vue'

import { useI18n } from 'vue-i18n'

import ActivityFeed from '@/components/admin/platform/ActivityFeed.vue'
import AuditLogTable from '@/components/admin/platform/AuditLogTable.vue'

/**
 * Platform activity and the admin log (`/admin/activity`): first what
 * superadmins did, then what happened on the platform. The two links at the
 * top jump to either section.
 */
const { t } = useI18n()

const SECTIONS = [
  { id: 'admin-log', heading: 'admin-log-heading', label: 'adminPlatform.audit.title' },
  {
    id: 'platform-activity',
    heading: 'platform-activity-heading',
    label: 'adminPlatform.activity.feed.title',
  },
] as const

/** Scroll to a section and move focus to its heading, without the router seeing a hash. */
async function jump(section: (typeof SECTIONS)[number]) {
  await nextTick()
  const target = document.getElementById(section.id)
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  document.getElementById(section.heading)?.focus({ preventScroll: true })
}
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <h1 data-testid="page-heading" class="text-2xl font-bold sm:text-3xl">
        {{ t('adminPlatform.activity.title') }}
      </h1>
      <nav :aria-label="t('adminPlatform.activity.sections')" class="flex flex-wrap gap-1.5">
        <a
          v-for="section in SECTIONS"
          :key="section.id"
          :href="`#${section.id}`"
          class="inline-flex min-h-9 items-center rounded-full border bg-card px-3.5 text-sm font-semibold transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          :data-testid="`activity-jump-${section.id}`"
          @click.prevent="jump(section)"
        >
          {{ t(section.label) }}
        </a>
      </nav>
    </header>

    <AuditLogTable />
    <ActivityFeed />
  </div>
</template>
