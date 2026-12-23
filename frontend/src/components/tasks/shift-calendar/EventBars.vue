<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { CalendarEvent, EventBar } from './types'
import { BAR_HEIGHT, LANE_HEIGHT } from './types'

defineProps<{
  bars: EventBar[]
  hoveredEventId: string | null
  topOffset?: number
}>()

const emit = defineEmits<{
  navigateEvent: [event: CalendarEvent]
  hover: [eventId: string | null]
}>()

const { t } = useI18n()
</script>

<template>
  <div
    v-for="bar in bars"
    :key="'bar-' + bar.event.id"
    class="absolute z-10"
    :style="{
      top: `${(topOffset ?? 28) + bar.lane * LANE_HEIGHT}px`,
      left: `calc(${bar.startCol} / 7 * 100% + 4px)`,
      width: `calc(${bar.span} / 7 * 100% - 8px)`,
      height: `${BAR_HEIGHT}px`,
    }"
  >
    <!-- A name to read for everyone, a button only for those with a page to open. -->
    <component
      :is="bar.event.canOpen ? 'button' : 'div'"
      :type="bar.event.canOpen ? 'button' : undefined"
      class="flex h-full w-full items-center truncate px-1.5 text-left text-xs font-medium text-amber-800 dark:text-amber-400 transition-colors"
      :class="[
        bar.isStart && bar.isEnd
          ? 'rounded'
          : bar.isStart
            ? 'rounded-l'
            : bar.isEnd
              ? 'rounded-r'
              : '',
        bar.event.canOpen && hoveredEventId === bar.event.id
          ? 'bg-amber-500/25'
          : 'bg-amber-500/15',
      ]"
      :style="{
        marginLeft: bar.isStart ? '0' : '-4px',
        paddingLeft: bar.isStart ? undefined : '6px',
        width:
          !bar.isStart && !bar.isEnd
            ? 'calc(100% + 8px)'
            : !bar.isStart
              ? 'calc(100% + 4px)'
              : !bar.isEnd
                ? 'calc(100% + 4px)'
                : undefined,
      }"
      :aria-label="
        bar.event.canOpen
          ? t('duties.tasks.calendar.openEvent', { name: bar.event.name })
          : undefined
      "
      @mouseenter="emit('hover', bar.event.id)"
      @mouseleave="emit('hover', null)"
      @click="bar.event.canOpen && emit('navigateEvent', bar.event)"
    >
      <span v-if="bar.isStart || bar.startCol === 0" class="truncate">{{ bar.event.name }}</span>
    </component>
  </div>
</template>
