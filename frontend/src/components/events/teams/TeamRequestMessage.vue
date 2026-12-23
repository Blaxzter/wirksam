<script setup lang="ts">
/**
 * A requester's own words, quoted. A long note starts at three lines, so it
 * never pushes the buttons off a phone screen, and opens in place: whoever
 * decides must be able to read all of it.
 */
import { ref, useTemplateRef } from 'vue'

import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

defineProps<{ message: string }>()

const { t } = useI18n()

const text = useTemplateRef<HTMLElement>('text')
const expanded = ref(false)
/** Whether the three lines cut something off; only then is there more to show. */
const clipped = ref(false)

useResizeObserver(text, () => {
  const el = text.value
  if (el && !expanded.value) clipped.value = el.scrollHeight > el.clientHeight + 1
})
</script>

<template>
  <!-- The padding sits outside the clamp: inside it, half a fourth line showed. -->
  <blockquote class="space-y-1 rounded-md bg-muted px-3 py-2 text-sm">
    <p
      ref="text"
      class="whitespace-pre-line break-words"
      :class="expanded ? '' : 'line-clamp-3'"
      data-testid="team-request-message"
    >
      {{ message }}
    </p>
    <button
      v-if="clipped"
      type="button"
      class="py-1 text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      :aria-expanded="expanded"
      data-testid="btn-team-request-message"
      @click="expanded = !expanded"
    >
      {{ expanded ? t('teams.requests.showLess') : t('teams.requests.showAll') }}
    </button>
  </blockquote>
</template>
