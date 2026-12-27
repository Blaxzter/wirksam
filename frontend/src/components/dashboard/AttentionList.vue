<script setup lang="ts">
/**
 * The organiser's to-do list, and only theirs: a plain member never gets this
 * block at all, because the backend sends `attention: null` for them.
 *
 * Every line is a count that implies an action, so every line is a link, with
 * the count first in a tinted square: red for shifts nobody is on, amber for
 * shifts short of people, plain for requests and drafts that can wait. It
 * renders nothing when every count is zero: an empty "needs your attention"
 * panel trains people to stop reading it.
 */
import { useI18n } from 'vue-i18n'
import type { RouteLocationRaw } from 'vue-router'

import { teamsPageLocation } from '@/composables/useTeams'

import AttentionRow from '@/components/dashboard/AttentionRow.vue'

import { manageRoute } from '@/lib/areas'
import { type AttentionItem, attentionShiftsRoute } from '@/lib/dashboard'

const props = defineProps<{
  /** `attentionItems(feed.attention)` */
  items: AttentionItem[]
  /** The event the counts are for; the team requests link to its Teams page. */
  eventId: string | null
}>()

const { t } = useI18n()

function linkFor(item: AttentionItem): RouteLocationRaw {
  switch (item.key) {
    case 'empty':
    case 'short':
      return attentionShiftsRoute(item.key, item.days)
    case 'requests':
      // Join requests are decided on the People page of the event's admin area.
      // Without an id there is no address there; the old one finds the event itself.
      return props.eventId
        ? manageRoute(props.eventId, 'people')
        : { name: 'event-settings', query: { tab: 'people' } }
    case 'team-requests':
      return teamsPageLocation(props.eventId)
    default:
      return { name: 'tasks' }
  }
}

/** The count is in the square, so the label carries none of its own. */
function labelFor(item: AttentionItem): string {
  switch (item.key) {
    case 'empty':
      return t('dashboard.home.attention.emptyShifts', { days: item.days }, item.count)
    case 'short':
      return t('dashboard.home.attention.shortShifts', { days: item.days }, item.count)
    case 'requests':
      return t('dashboard.home.attention.joinRequests', item.count)
    case 'team-requests':
      return t('dashboard.home.attention.teamRequests', item.count)
    default:
      return t('dashboard.home.attention.draftTasks', item.count)
  }
}
</script>

<template>
  <section
    v-if="items.length > 0"
    data-testid="dashboard-attention"
    aria-labelledby="dashboard-attention-title"
    class="min-w-0 rounded-2xl border bg-card text-card-foreground @4xl:rounded-[22px] @4xl:px-1 @4xl:pt-1"
  >
    <div class="px-4 pt-3.5 pb-1 @4xl:pt-4">
      <h2 id="dashboard-attention-title" class="text-[17px] font-bold @4xl:text-lg">
        {{ t('dashboard.home.attention.title') }}
      </h2>
      <p class="mt-0.5 text-sm text-muted-foreground">
        {{ t('dashboard.home.attention.subtitle') }}
      </p>
    </div>
    <ul class="px-2 pt-1 pb-2">
      <li v-for="item in items" :key="item.key">
        <AttentionRow
          :to="linkFor(item)"
          :count="item.count"
          :tone="item.tone"
          :data-testid="'attention-' + item.key"
        >
          {{ labelFor(item) }}
        </AttentionRow>
      </li>
    </ul>
  </section>
</template>
