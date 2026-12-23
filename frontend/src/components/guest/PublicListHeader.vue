<script setup lang="ts">
/**
 * The top of a shared list's public page: the event and its days, the list's
 * title and its intro.
 *
 * Title and intro are organiser text on a page that strangers trust, so both
 * are plain interpolation. The intro keeps its line breaks and nothing else:
 * no HTML, no Markdown, no links made clickable (`lib/markdown.ts` is for
 * location descriptions only). An address written into it stays text.
 *
 * Once a shift is picked the header steps back (`compact`): smaller, and without
 * the intro, so a phone shows the form's first field and not the banner again.
 */
import { computed, useTemplateRef } from 'vue'

import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import type { PublicSharedList } from '@/client/types.gen'

const props = withDefaults(
  defineProps<{
    list: PublicSharedList
    /** `p` where the header is a picture of the page inside another one (the preview). */
    headingTag?: 'h1' | 'p'
    /** The steps after the list: the title only. */
    compact?: boolean
  }>(),
  { headingTag: 'h1', compact: false },
)

const { t } = useI18n()
const { formatDaySpan } = useFormatters()
const title = useTemplateRef<HTMLElement>('title')

const eventLine = computed(() =>
  t('guestSignup.page.eventLine', {
    event: props.list.event.name,
    days: formatDaySpan(props.list.event.start_date, props.list.event.end_date),
  }),
)

/** Where the page puts focus when it returns to the list. */
function focus(): void {
  title.value?.focus({ preventScroll: true })
}

defineExpose({ focus })
</script>

<template>
  <header
    class="rounded-2xl bg-hero text-hero-foreground"
    :class="compact ? 'space-y-0.5 px-4 py-3' : 'space-y-2 p-5 sm:p-6'"
  >
    <p
      class="font-semibold text-hero-foreground/85"
      :class="compact ? 'text-xs' : 'text-sm'"
      data-testid="shared-list-event"
    >
      {{ eventLine }}
    </p>
    <component
      :is="headingTag"
      ref="title"
      :data-testid="headingTag === 'h1' ? 'page-heading' : undefined"
      :tabindex="headingTag === 'h1' ? -1 : undefined"
      class="leading-tight font-bold tracking-tight break-words focus:outline-none"
      :class="compact ? 'text-base' : 'text-2xl'"
    >
      {{ list.title }}
    </component>
    <p
      v-if="list.intro && !compact"
      class="text-sm leading-relaxed break-words whitespace-pre-line"
      data-testid="shared-list-intro"
    >
      {{ list.intro }}
    </p>
  </header>
</template>
