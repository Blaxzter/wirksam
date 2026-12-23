<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { CalendarDays, Check, Globe, Lock, Star, Users } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import Badge from '@/components/ui/badge/Badge.vue'
import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent } from '@/components/ui/card'

import MarkdownBody from '@/components/content/MarkdownBody.vue'
import EventLogo from '@/components/events/EventLogo.vue'

import type { EventRead } from '@/client/types.gen'
import { isWordmark } from '@/lib/event-appearance'
import { roleLabelKey } from '@/lib/event-roles'
import { formatDate } from '@/lib/format'
import { focusHeading } from '@/lib/utils'

/** `openShifts` counts the shifts that still need somebody. */
export type EventStats = { openShifts: number }

const props = defineProps<{
  event: EventRead
  stats: EventStats | undefined
  isCurrent: boolean
  isPending: boolean
  /**
   * "pick" — an event you already belong to, chosen with a radio-style tap.
   * "discover" — a public event you could ask to join, with its own button.
   */
  variant?: 'pick' | 'discover'
  requesting?: boolean
}>()

const wide = computed(() => isWordmark(props.event))

const emit = defineEmits<{
  select: [event: EventRead]
  requestJoin: [event: EventRead]
}>()

const { t } = useI18n()

const isDiscover = computed(() => props.variant === 'discover')
const requestStatus = computed(() => props.event.join_request_status ?? null)
const hasRequested = computed(() => requestStatus.value === 'pending')

const nameRef = ref<HTMLElement | null>(null)
const requestButton = ref<InstanceType<typeof Button> | null>(null)

// The button that was pressed is greyed out while the request runs and then
// makes way for a badge, and focus goes with it. Keep it on this card.
watch(
  () => props.requesting,
  async (now, before) => {
    if (now || !before) return
    await nextTick()
    if (document.activeElement && document.activeElement !== document.body) return
    if (hasRequested.value) focusHeading(nameRef.value)
    else (requestButton.value?.$el as HTMLElement | undefined)?.focus()
  },
)

// Clicking the card body only stages a selection in "pick" mode; in Discover
// the meaningful action is the explicit button, so the card is inert.
function handleActivate() {
  if (isDiscover.value) return
  emit('select', props.event)
}

/** Only for the card itself: swallowing the key in Discover would also take it from the button inside. */
function handleKey(event: KeyboardEvent) {
  if (isDiscover.value) return
  event.preventDefault()
  handleActivate()
}
</script>

<template>
  <Card
    data-testid="select-event-card"
    :data-event-id="props.event.id"
    :data-selected="props.isPending ? 'true' : undefined"
    :role="isDiscover ? undefined : 'radio'"
    :aria-checked="isDiscover ? undefined : props.isPending"
    :tabindex="isDiscover ? undefined : 0"
    class="py-0 transition-colors"
    :class="[
      isDiscover ? '' : 'cursor-pointer hover:border-primary',
      props.isPending ? 'border-primary ring-2 ring-primary/30' : '',
    ]"
    @click="handleActivate"
    @keydown.enter="handleKey"
    @keydown.space="handleKey"
  >
    <!-- One grid for both widths. From `sm` up the details and the action sit
         beside the name; on a phone they get the full width below it, so the
         name keeps its room. A wordmark is wide: it gets a row of its own above
         the name, with the action or the tick beside it. -->
    <CardContent
      class="grid gap-x-4 gap-y-2 p-4 sm:p-5"
      :class="wide ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[auto_minmax(0,1fr)_auto]'"
    >
      <EventLogo
        :event="props.event"
        size="lg"
        :class="wide ? 'row-start-1 self-start' : 'row-start-1 self-start sm:row-span-2'"
      />

      <div
        class="flex min-w-0 flex-wrap items-center gap-2"
        :class="
          wide
            ? 'col-span-2 row-start-2'
            : [
                'col-start-2 row-start-1 self-center sm:self-start',
                isDiscover ? 'max-sm:col-end-4' : '',
              ]
        "
      >
        <h3
          ref="nameRef"
          class="line-clamp-3 max-w-full text-lg leading-snug font-semibold break-words hyphens-auto"
        >
          {{ props.event.name }}
        </h3>
        <Badge v-if="props.isCurrent" variant="secondary">
          {{ t('duties.selectEvent.pick.current') }}
        </Badge>
        <Badge v-if="props.event.my_role" variant="outline" data-testid="event-role-badge">
          {{ t(roleLabelKey(props.event.my_role)) }}
        </Badge>
        <Badge v-if="props.event.is_featured" variant="secondary" class="gap-1">
          <Star class="h-3 w-3" />
          {{ t('duties.events.featured.badge') }}
        </Badge>
        <Badge v-if="props.event.status === 'draft'" variant="outline">
          {{ t('duties.events.status.draft') }}
        </Badge>
      </div>

      <div
        class="min-w-0 space-y-1.5"
        :class="
          wide ? 'col-span-2 row-start-3' : 'col-span-3 row-start-2 sm:col-span-1 sm:col-start-2'
        "
      >
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span class="flex items-center gap-2">
            <CalendarDays class="h-4 w-4 shrink-0" />
            {{ formatDate(props.event.start_date) }} – {{ formatDate(props.event.end_date) }}
          </span>
          <span class="flex items-center gap-1.5">
            <Users class="h-4 w-4 shrink-0" />
            {{
              t(
                'duties.events.members.count',
                { count: props.event.member_count ?? 0 },
                props.event.member_count ?? 0,
              )
            }}
          </span>
          <span class="flex items-center gap-1.5">
            <component
              :is="props.event.visibility === 'public' ? Globe : Lock"
              class="h-4 w-4 shrink-0"
            />
            {{ t(`duties.events.visibility.${props.event.visibility}.label`) }}
          </span>
        </div>

        <p
          v-if="!isDiscover && props.stats?.openShifts"
          class="text-sm font-medium"
          data-testid="event-open-shifts"
        >
          {{
            t(
              'duties.selectEvent.pick.stats',
              { count: props.stats.openShifts },
              props.stats.openShifts,
            )
          }}
        </p>
        <MarkdownBody
          v-else-if="isDiscover && props.event.description"
          :source="props.event.description"
          :clamp="2"
          class="text-sm text-muted-foreground"
        />
      </div>

      <!-- Discover: an explicit request-to-join action -->
      <div
        v-if="isDiscover"
        class="mt-1 sm:mt-0"
        :class="
          wide
            ? 'col-span-2 row-start-4 sm:col-span-1 sm:col-start-2 sm:row-start-1'
            : 'col-span-3 row-start-3 sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center'
        "
      >
        <Badge v-if="hasRequested" variant="secondary" data-testid="join-requested-badge">
          {{ t('duties.events.join.requested') }}
        </Badge>
        <Button
          v-else
          ref="requestButton"
          size="sm"
          class="w-full max-sm:h-10 sm:w-auto"
          data-testid="btn-request-join"
          :disabled="props.requesting"
          @click.stop="emit('requestJoin', props.event)"
        >
          {{ t('duties.events.join.request') }}
        </Button>
      </div>

      <!-- Pick: radio-style indicator -->
      <div
        v-else
        :class="[
          'row-start-1 flex size-11 items-center justify-center rounded-full transition-colors',
          wide ? 'col-start-2' : 'col-start-3 sm:row-span-2 sm:self-center',
          props.isPending
            ? 'bg-primary text-primary-foreground'
            : 'border-2 border-muted-foreground/30',
        ]"
        aria-hidden="true"
      >
        <Check v-if="props.isPending" class="h-5 w-5" :stroke-width="2.5" />
      </div>
    </CardContent>
  </Card>
</template>
