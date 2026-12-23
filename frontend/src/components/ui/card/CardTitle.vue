<script setup lang="ts">
import type { HTMLAttributes } from 'vue'

import { cn } from '@/lib/utils'

const props = withDefaults(
  defineProps<{
    class?: HTMLAttributes['class']
    /** Not stock: `h2` where the card is a section directly under the page's h1. */
    as?: 'h1' | 'h2' | 'h3' | 'h4' | 'div'
  }>(),
  { as: 'h3', class: undefined },
)
</script>

<template>
  <component
    :is="as"
    data-slot="card-title"
    :class="cn('leading-none font-semibold', props.class)"
  >
    <slot />
  </component>
</template>
