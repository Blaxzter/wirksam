<script setup lang="ts">
/**
 * "Manage Events" where the table has no room: one card per event with its
 * dates, state and people. The name opens the event's settings and the whole
 * card is its target; everything else sits in the ⋯ menu.
 */
import {
  CheckCircle2,
  Copy,
  EllipsisVertical,
  Globe,
  Lock,
  Pencil,
  Star,
  Trash2,
  Users,
} from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import { useMenuAction } from '@/composables/useMenuAction'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'

import type { EventRead } from '@/client/types.gen'
import { roleLabelKey } from '@/lib/event-roles'
import { formatDate } from '@/lib/format'
import { statusVariant } from '@/lib/status'

defineProps<{
  events: EventRead[]
  /** Read out as the list's name. */
  label: string
  loading?: boolean
  selectedEventId: string | null
  /** Only the platform superadmin can curate the home screen. */
  canFeature?: boolean
  featuringId?: string | null
}>()

const emit = defineEmits<{
  edit: [event: EventRead]
  clone: [event: EventRead]
  delete: [event: EventRead]
  toggleFeatured: [event: EventRead]
}>()

const { t } = useI18n()
/** Delete opens a dialog, which hands focus back to the menu's button. */
const menu = useMenuAction()
</script>

<template>
  <ul class="grid gap-2.5 md:grid-cols-2" :aria-label="label" :aria-busy="loading || undefined">
    <template v-if="loading && events.length === 0">
      <li
        v-for="i in 3"
        :key="i"
        class="space-y-2.5 rounded-xl border bg-card p-4"
        aria-hidden="true"
      >
        <Skeleton class="h-5 w-3/5" />
        <Skeleton class="h-4 w-2/5" />
        <Skeleton class="h-5 w-4/5 rounded-full" />
      </li>
    </template>
    <li
      v-for="event in events"
      v-else
      :key="event.id"
      class="relative flex items-start gap-1 rounded-xl border bg-card py-1 pr-1 pl-4 transition-colors has-[a:hover]:border-primary/50"
      :class="event.id === selectedEventId ? 'border-primary/60 bg-primary/5' : ''"
      data-testid="admin-event-card"
      :data-current="event.id === selectedEventId ? 'true' : undefined"
    >
      <div class="grid min-w-0 flex-1 gap-1.5 py-2.5">
        <RouterLink
          :to="{ name: 'event-settings', params: { eventId: event.id } }"
          class="leading-snug font-semibold break-words outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
        >
          {{ event.name }}
        </RouterLink>
        <p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span>
            {{ formatDate(event.start_date) }}
            <template v-if="event.end_date !== event.start_date">
              – {{ formatDate(event.end_date) }}
            </template>
          </span>
          <span class="inline-flex items-center gap-1.5">
            <Users class="size-3.5" aria-hidden="true" />
            <span aria-hidden="true">{{ event.member_count ?? 0 }}</span>
            <span class="sr-only">
              {{
                t(
                  'duties.events.members.count',
                  { count: event.member_count ?? 0 },
                  event.member_count ?? 0,
                )
              }}
            </span>
          </span>
        </p>
        <div class="flex flex-wrap items-center gap-1.5">
          <Badge
            v-if="event.id === selectedEventId"
            class="gap-1"
            data-testid="badge-current-event"
          >
            <CheckCircle2 class="size-3" />
            {{ t('duties.selectEvent.pick.current') }}
          </Badge>
          <Badge :variant="statusVariant(event.status)">
            {{ t(`duties.events.statuses.${event.status ?? 'draft'}`) }}
          </Badge>
          <Badge variant="outline" class="gap-1">
            <component :is="event.visibility === 'public' ? Globe : Lock" class="size-3" />
            {{ t(`duties.events.visibility.${event.visibility}.label`) }}
          </Badge>
          <Badge v-if="event.my_role" variant="outline">
            {{ t(roleLabelKey(event.my_role)) }}
          </Badge>
          <Badge v-if="canFeature && event.is_featured" variant="outline" class="gap-1">
            <Star class="size-3 fill-amber-400 text-amber-500" />
            {{ t('duties.events.featured.badge') }}
          </Badge>
        </div>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button
            variant="ghost"
            size="icon"
            class="relative z-10 size-11 shrink-0"
            :aria-label="t('admin.events.menuFor', { name: event.name })"
            data-testid="btn-event-menu"
          >
            <EllipsisVertical aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          class="max-w-[calc(100vw-2rem)]"
          @close-auto-focus="menu.onCloseAutoFocus"
        >
          <DropdownMenuItem data-testid="btn-edit-event" @select="emit('edit', event)">
            <Pencil aria-hidden="true" />
            {{ t('common.actions.edit') }}
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="btn-clone-event-row" @select="emit('clone', event)">
            <Copy aria-hidden="true" />
            {{ t('duties.events.clone.action') }}
          </DropdownMenuItem>
          <DropdownMenuItem
            v-if="canFeature"
            :disabled="featuringId === event.id || event.visibility !== 'public'"
            data-testid="btn-toggle-featured"
            @select="emit('toggleFeatured', event)"
          >
            <Star
              aria-hidden="true"
              :class="event.is_featured ? 'fill-amber-400 text-amber-500' : ''"
            />
            {{
              event.visibility !== 'public'
                ? t('duties.events.featured.requiresPublic')
                : event.is_featured
                  ? t('duties.events.featured.remove')
                  : t('duties.events.featured.add')
            }}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            data-testid="btn-delete-event"
            @select="menu.after(() => emit('delete', event))"
          >
            <Trash2 aria-hidden="true" />
            {{ t('common.actions.delete') }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  </ul>
</template>
