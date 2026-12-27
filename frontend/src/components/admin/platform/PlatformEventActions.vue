<script setup lang="ts">
import { computed } from 'vue'

import {
  Copy,
  EllipsisVertical,
  ExternalLink,
  Loader2,
  Star,
  StarOff,
  Trash2,
  UserRoundCog,
} from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useMenuAction } from '@/composables/useMenuAction'

import Button from '@/components/ui/button/Button.vue'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import type { AdminEventRow } from '@/client/types.gen'

/**
 * The ⋯ menu of one row of `/admin/events`: open the event, feature it on the
 * home page (public events only, as the API insists), copy it, choose a new
 * owner, delete it. The last two open a dialog in the parent, once the menu has
 * closed and handed focus back to its button.
 */
const props = defineProps<{
  event: AdminEventRow
  /** A request for this row is under way: spinner on the button, menu shut. */
  busy?: boolean
}>()

const emit = defineEmits<{
  open: [event: AdminEventRow]
  toggleFeatured: [event: AdminEventRow]
  clone: [event: AdminEventRow]
  assignOwner: [event: AdminEventRow]
  delete: [event: AdminEventRow]
}>()

const { t } = useI18n()
const menu = useMenuAction()

/** Taking a private event off the home page stays possible; putting one there does not. */
const featureBlocked = computed(
  () => !props.event.is_featured && props.event.visibility !== 'public',
)
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button
        variant="outline"
        size="icon"
        class="size-9"
        :disabled="props.busy"
        :aria-busy="props.busy ? 'true' : undefined"
        :aria-label="t('adminPlatform.events.actions.menu', { name: props.event.name })"
        data-testid="platform-event-actions"
      >
        <Loader2 v-if="props.busy" class="size-4 animate-spin" aria-hidden="true" />
        <EllipsisVertical v-else class="size-4" aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-72" @close-auto-focus="menu.onCloseAutoFocus">
      <DropdownMenuLabel class="truncate text-xs font-semibold text-muted-foreground">
        {{ props.event.name }}
      </DropdownMenuLabel>
      <DropdownMenuItem data-testid="platform-event-open" @select="emit('open', props.event)">
        <ExternalLink class="mr-2 size-4" aria-hidden="true" />
        {{ t('adminPlatform.events.actions.open') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        :disabled="featureBlocked"
        data-testid="platform-event-feature"
        @select="emit('toggleFeatured', props.event)"
      >
        <StarOff v-if="props.event.is_featured" class="mr-2 size-4" aria-hidden="true" />
        <Star v-else class="mr-2 size-4" aria-hidden="true" />
        <span class="flex flex-col">
          <span>
            {{
              props.event.is_featured
                ? t('adminPlatform.events.actions.unfeature')
                : t('adminPlatform.events.actions.feature')
            }}
          </span>
          <span v-if="featureBlocked" class="text-xs text-muted-foreground">
            {{ t('adminPlatform.events.actions.featurePrivate') }}
          </span>
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem data-testid="platform-event-clone" @select="emit('clone', props.event)">
        <Copy class="mr-2 size-4" aria-hidden="true" />
        {{ t('duties.events.clone.action') }}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        class="font-semibold"
        data-testid="platform-event-assign-owner"
        @select="menu.after(() => emit('assignOwner', props.event))"
      >
        <UserRoundCog class="mr-2 size-4" aria-hidden="true" />
        {{ t('adminPlatform.events.actions.assignOwner') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        class="text-destructive focus:bg-destructive/10 focus:text-destructive dark:focus:bg-destructive/30"
        data-testid="platform-event-delete"
        @select="menu.after(() => emit('delete', props.event))"
      >
        <Trash2 class="mr-2 size-4 text-destructive" aria-hidden="true" />
        {{ t('adminPlatform.events.actions.delete') }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
