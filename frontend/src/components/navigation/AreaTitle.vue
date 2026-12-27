<script setup lang="ts">
import { ArrowLeft, CalendarOff, ShieldCheck } from '@lucide/vue'
import { RouterLink } from 'vue-router'

import { useAreaStore } from '@/stores/area'

import { useAreaNav } from '@/composables/useAreaNav'

import { Skeleton } from '@/components/ui/skeleton'

import EventLogo from '@/components/events/EventLogo.vue'

/**
 * Which admin area this is: the event's tile or the platform's shield, the
 * name, and a word for the level, so that it never hangs on the bar's colour
 * alone. In the top bar and, without the way back, in the head of the sidebar;
 * folded away, that one keeps only the picture.
 */
defineProps<{
  /** The way out, for phones: from `md` up it is in the sidebar. */
  withBack?: boolean
}>()

const areaStore = useAreaStore()
const { area, title, back } = useAreaNav()
</script>

<template>
  <div class="flex min-w-0 items-center gap-2" data-testid="area-title">
    <RouterLink
      v-if="withBack"
      :to="back.to"
      :aria-label="back.label"
      class="-ml-2 inline-flex h-11 min-w-11 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring md:hidden"
      data-testid="area-back-mobile"
    >
      <ArrowLeft class="size-4 shrink-0" aria-hidden="true" />
      {{ back.shortLabel }}
    </RouterLink>

    <span
      v-if="area === 'platform'"
      class="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent"
    >
      <ShieldCheck class="size-5" aria-hidden="true" />
    </span>
    <!-- On a card of its own: logos are drawn for the page, not for a bar in
         the event's colour, and a letter tile can have that very colour. -->
    <span
      v-else-if="areaStore.managedEvent"
      class="flex shrink-0 rounded-md bg-card text-card-foreground ring-2 ring-card"
    >
      <EventLogo :event="areaStore.managedEvent" size="sm" />
    </span>
    <span
      v-else-if="areaStore.problem"
      class="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent"
      data-testid="area-title-unavailable"
    >
      <CalendarOff class="size-5" aria-hidden="true" />
    </span>
    <Skeleton v-else class="size-8 shrink-0 bg-foreground/20" />

    <span class="grid min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
      <span v-if="title.name" class="truncate text-sm font-semibold">{{ title.name }}</span>
      <Skeleton v-else class="my-0.5 h-4 w-28 bg-foreground/20" data-testid="area-title-loading" />
      <span class="truncate text-xs text-muted-foreground">{{ title.word }}</span>
    </span>
  </div>
</template>
