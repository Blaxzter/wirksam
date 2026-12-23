<script setup lang="ts">
import type { Component } from 'vue'

/**
 * The header of one step of the task wizard: icon, name and what it asks for.
 * The slot takes a summary; it sits under the text on a phone, where beside it
 * there is no room, and at the right from `sm` on.
 */
defineProps<{ icon: Component; title: string; description: string }>()
</script>

<template>
  <div class="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
    <component :is="icon" class="size-5 shrink-0 text-primary max-sm:mt-0.5" aria-hidden="true" />
    <div
      class="flex min-w-0 flex-1 flex-col gap-1.5 text-left sm:flex-row sm:items-center sm:gap-3"
    >
      <div class="min-w-0">
        <p class="font-semibold">{{ title }}</p>
        <p class="text-sm font-normal text-muted-foreground">{{ description }}</p>
      </div>
      <slot />
    </div>
  </div>
</template>
