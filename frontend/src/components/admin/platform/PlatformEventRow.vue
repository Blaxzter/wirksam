<script setup lang="ts">
import { computed } from 'vue'

import { Star, TriangleAlert } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'

import { TableCell, TableRow } from '@/components/ui/table'

import PlatformEventActions from '@/components/admin/platform/PlatformEventActions.vue'

import type { AdminEventRow } from '@/client/types.gen'
import { percentLabel, timeAgo } from '@/lib/admin-platform'

/**
 * One event of `/admin/events`: a table row from laptop width up, a card on
 * anything narrower. Owners only as the short label the API gives; guests of
 * shared lists are not among the people counted.
 */
const props = defineProps<{
  event: AdminEventRow
  variant: 'table' | 'card'
  now: Date
  busy?: boolean
}>()

const emit = defineEmits<{
  open: [event: AdminEventRow]
  toggleFeatured: [event: AdminEventRow]
  clone: [event: AdminEventRow]
  assignOwner: [event: AdminEventRow]
  delete: [event: AdminEventRow]
}>()

const { t, locale } = useI18n()
const { formatDaySpan } = useFormatters()

const timeStatusClass = computed(() =>
  props.event.time_status === 'running' ? 'font-semibold text-primary' : 'text-muted-foreground',
)
const timeStatusMark = computed(
  () => ({ running: '●', upcoming: '○', past: '' })[props.event.time_status],
)

const dates = computed(() => formatDaySpan(props.event.start_date, props.event.end_date, 'short'))
const lastActive = computed(() => timeAgo(props.event.last_activity_at, props.now, t, locale.value))

const bookedTitle = computed(() =>
  props.event.booked_percent === null
    ? t('adminPlatform.events.noSlots')
    : t('adminPlatform.events.booked', {
        booked: props.event.slots_booked,
        total: props.event.slots_total,
      }),
)
const bookedWidth = computed(
  () => `${Math.min(100, Math.max(0, props.event.booked_percent ?? 0))}%`,
)
</script>

<template>
  <TableRow
    v-if="props.variant === 'table'"
    :data-testid="`platform-event-row-${props.event.id}`"
    :aria-busy="props.busy ? 'true' : undefined"
  >
    <th scope="row" class="p-2 pl-4 text-left align-middle font-normal whitespace-normal">
      <div class="flex flex-col gap-0.5">
        <span class="font-semibold break-words" data-testid="platform-event-name">
          {{ props.event.name }}
          <span
            v-if="props.event.is_featured"
            class="text-amber-700 dark:text-amber-400"
            :title="t('adminPlatform.events.featured')"
            data-testid="platform-event-featured"
          >
            <Star class="inline size-3.5 -translate-y-px fill-current" aria-hidden="true" />
            <span class="sr-only">{{ t('adminPlatform.events.featured') }}</span>
          </span>
        </span>
        <span class="flex flex-wrap items-center gap-1.5 text-xs">
          <span :class="timeStatusClass" data-testid="platform-event-time-status">
            <span v-if="timeStatusMark" aria-hidden="true">{{ timeStatusMark }}</span>
            {{ t(`adminPlatform.events.timeStatus.${props.event.time_status}`) }}
          </span>
          <span
            v-if="props.event.status !== 'published'"
            class="rounded-md bg-muted px-1.5 py-px font-semibold text-muted-foreground"
          >
            {{ t(`adminPlatform.events.status.${props.event.status}`) }}
          </span>
        </span>
      </div>
    </th>
    <TableCell class="whitespace-normal" data-testid="platform-event-owner">
      <span v-if="props.event.has_active_owner && props.event.owner">
        {{ props.event.owner.label }}
      </span>
      <div v-else class="flex flex-col items-start gap-0.5">
        <span
          class="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive"
          data-testid="platform-event-no-owner"
        >
          <TriangleAlert class="size-3.5" aria-hidden="true" />
          {{ t('adminPlatform.events.noActiveOwner') }}
        </span>
        <span v-if="props.event.owner" class="text-xs text-muted-foreground">
          {{ t('adminPlatform.events.inactiveOwner', { name: props.event.owner.label }) }}
        </span>
      </div>
    </TableCell>
    <TableCell class="whitespace-normal tabular-nums">{{ dates }}</TableCell>
    <TableCell>{{ t(`adminPlatform.events.visibility.${props.event.visibility}`) }}</TableCell>
    <TableCell class="text-right tabular-nums">{{ props.event.member_count }}</TableCell>
    <TableCell :title="bookedTitle" data-testid="platform-event-booked">
      <div v-if="props.event.booked_percent !== null" class="flex items-center gap-2">
        <div class="h-1.5 min-w-12 flex-1 rounded-full bg-muted" aria-hidden="true">
          <div class="h-full rounded-full bg-primary" :style="{ width: bookedWidth }" />
        </div>
        <span class="w-11 text-right tabular-nums" aria-hidden="true">
          {{ percentLabel(props.event.booked_percent, locale) }}
        </span>
        <span class="sr-only">{{ bookedTitle }}</span>
      </div>
      <template v-else>
        <span class="text-muted-foreground" aria-hidden="true">–</span>
        <span class="sr-only">{{ bookedTitle }}</span>
      </template>
    </TableCell>
    <TableCell class="whitespace-normal text-muted-foreground">{{ lastActive }}</TableCell>
    <TableCell class="pr-4 text-right">
      <PlatformEventActions
        :event="props.event"
        :busy="props.busy"
        @open="emit('open', $event)"
        @toggle-featured="emit('toggleFeatured', $event)"
        @clone="emit('clone', $event)"
        @assign-owner="emit('assignOwner', $event)"
        @delete="emit('delete', $event)"
      />
    </TableCell>
  </TableRow>

  <li
    v-else
    class="rounded-xl border bg-card p-4 text-sm"
    :data-testid="`platform-event-row-${props.event.id}`"
    :aria-busy="props.busy ? 'true' : undefined"
  >
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0 space-y-0.5">
        <!-- h2: the cards are the page's content, right under its h1. -->
        <h2 class="font-semibold break-words" data-testid="platform-event-name">
          {{ props.event.name }}
          <span
            v-if="props.event.is_featured"
            class="text-amber-700 dark:text-amber-400"
            :title="t('adminPlatform.events.featured')"
            data-testid="platform-event-featured"
          >
            <Star class="inline size-3.5 -translate-y-px fill-current" aria-hidden="true" />
            <span class="sr-only">{{ t('adminPlatform.events.featured') }}</span>
          </span>
        </h2>
        <p class="flex flex-wrap items-center gap-1.5 text-xs">
          <span :class="timeStatusClass" data-testid="platform-event-time-status">
            <span v-if="timeStatusMark" aria-hidden="true">{{ timeStatusMark }}</span>
            {{ t(`adminPlatform.events.timeStatus.${props.event.time_status}`) }}
          </span>
          <span class="text-muted-foreground" aria-hidden="true">·</span>
          <span class="text-muted-foreground tabular-nums">{{ dates }}</span>
          <span
            v-if="props.event.status !== 'published'"
            class="rounded-md bg-muted px-1.5 py-px font-semibold text-muted-foreground"
          >
            {{ t(`adminPlatform.events.status.${props.event.status}`) }}
          </span>
        </p>
      </div>
      <PlatformEventActions
        :event="props.event"
        :busy="props.busy"
        @open="emit('open', $event)"
        @toggle-featured="emit('toggleFeatured', $event)"
        @clone="emit('clone', $event)"
        @assign-owner="emit('assignOwner', $event)"
        @delete="emit('delete', $event)"
      />
    </div>

    <dl class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
      <dt class="text-muted-foreground">{{ t('adminPlatform.events.columns.owner') }}</dt>
      <dd data-testid="platform-event-owner">
        <span v-if="props.event.has_active_owner && props.event.owner">
          {{ props.event.owner.label }}
        </span>
        <span v-else class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span
            class="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-px font-semibold text-destructive"
            data-testid="platform-event-no-owner"
          >
            <TriangleAlert class="size-3" aria-hidden="true" />
            {{ t('adminPlatform.events.noActiveOwner') }}
          </span>
          <span v-if="props.event.owner" class="text-muted-foreground">
            {{ t('adminPlatform.events.inactiveOwner', { name: props.event.owner.label }) }}
          </span>
        </span>
      </dd>
      <dt class="text-muted-foreground">{{ t('adminPlatform.events.columns.visibility') }}</dt>
      <dd>{{ t(`adminPlatform.events.visibility.${props.event.visibility}`) }}</dd>
      <dt class="text-muted-foreground">{{ t('adminPlatform.events.columns.members') }}</dt>
      <dd class="tabular-nums">{{ props.event.member_count }}</dd>
      <dt class="text-muted-foreground">{{ t('adminPlatform.events.columns.booked') }}</dt>
      <dd data-testid="platform-event-booked">
        <span v-if="props.event.booked_percent !== null" class="flex items-center gap-2">
          <span class="h-1.5 max-w-32 flex-1 rounded-full bg-muted" aria-hidden="true">
            <span class="block h-full rounded-full bg-primary" :style="{ width: bookedWidth }" />
          </span>
          <span class="tabular-nums">{{ percentLabel(props.event.booked_percent, locale) }}</span>
          <span class="sr-only">{{ bookedTitle }}</span>
        </span>
        <span v-else class="text-muted-foreground">{{ bookedTitle }}</span>
      </dd>
      <dt class="text-muted-foreground">{{ t('adminPlatform.events.columns.lastActive') }}</dt>
      <dd class="text-muted-foreground">{{ lastActive }}</dd>
    </dl>
  </li>
</template>
