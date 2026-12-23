<script setup lang="ts">
import { ArrowLeftIcon } from '@lucide/vue'

import { Button } from '@/components/ui/button'

/**
 * The frame of the legal pages: privacy, terms and legal notice. A way back,
 * the title and the text in one reading column, lined up with the header (its
 * width and gutters) rather than with the wider page container around it.
 */
defineProps<{ title: string; subtitle: string }>()
</script>

<template>
  <!-- 70rem plus these gutters is the header's `max-w-6xl` without its own. -->
  <div class="mx-auto max-w-[70rem] sm:px-2">
    <!-- German titles such as "Datenschutzerklärung" are wider than a small phone. -->
    <div class="max-w-prose space-y-8 break-words [&_h2]:hyphens-auto">
      <div>
        <Button variant="ghost" size="sm" class="-ml-3 gap-2" as-child>
          <RouterLink :to="{ name: 'landing' }">
            <ArrowLeftIcon class="size-4" aria-hidden="true" />
            {{ $t('auth.backToHome') }}
          </RouterLink>
        </Button>
        <h1 data-testid="page-heading" class="mt-4 text-2xl font-bold hyphens-auto sm:text-3xl">
          {{ title }}
        </h1>
        <p class="mt-2 text-muted-foreground">{{ subtitle }}</p>
      </div>

      <slot />
    </div>
  </div>
</template>
