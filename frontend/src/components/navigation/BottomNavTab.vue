<script setup lang="ts">
import { type Component, useAttrs } from 'vue'

import { type RouteLocationRaw, RouterLink } from 'vue-router'

/**
 * One place in a phone's bottom bar: a link, or without `to` a button. The
 * test id and ARIA attributes come from the caller and fall through.
 */
defineProps<{
  to?: RouteLocationRaw
  label: string
  icon: Component
  active: boolean
  badge?: string
  /** What a screen reader hears in place of the badge. */
  badgeLabel?: string
  /** Something to decide, or only something new to read. */
  dot?: 'waiting' | 'new'
}>()

const emit = defineEmits<{ click: [] }>()

const attrs = useAttrs()
</script>

<template>
  <!-- `aria-current` is said explicitly: RouterLink's own only fires on an exact
       match, so a task's detail page would light the Tasks tab without
       announcing it. A button is no page and never claims to be the current one. -->
  <component
    :is="to ? RouterLink : 'button'"
    :to="to"
    :type="to ? undefined : 'button'"
    :aria-current="to && active ? 'page' : undefined"
    class="flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-0.5"
    :class="active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'"
    @click="emit('click')"
  >
    <span
      class="relative flex h-7 w-[52px] items-center justify-center rounded-full"
      :class="active ? 'bg-primary/10' : ''"
    >
      <component :is="icon" class="size-5" aria-hidden="true" />
      <span
        v-if="badge"
        class="absolute top-0 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-700 px-1 text-[10px] font-bold text-white"
      >
        <span :aria-hidden="badgeLabel ? 'true' : undefined">{{ badge }}</span>
        <span v-if="badgeLabel" class="sr-only">{{ badgeLabel }}</span>
      </span>
      <span
        v-else-if="dot === 'waiting'"
        class="absolute top-0.5 right-3 size-2 rounded-full bg-red-700"
        :data-testid="`${attrs['data-testid']}-dot`"
      />
      <span
        v-else-if="dot === 'new'"
        class="absolute top-0.5 right-3 size-2 rounded-full bg-primary"
      />
    </span>
    <!-- Five tabs leave 64 px each on a 320 px phone. `px-0.5` keeps 60 px for
         the label, which "Buchungen" needs at the active tab's semibold weight. -->
    <span
      class="max-w-full truncate px-0.5 text-[11px]"
      :class="active ? 'font-semibold' : 'font-medium'"
    >
      {{ label }}
    </span>
  </component>
</template>
