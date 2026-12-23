<script setup lang="ts">
import { CalendarDays, Lock, MapPin, Trash2, UsersRound } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import { useAuthStore } from '@/stores/auth'

import { useFormatters } from '@/composables/useFormatters'

import Badge from '@/components/ui/badge/Badge.vue'
import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

import TeamJoinButton from '@/components/tasks/TeamJoinButton.vue'
import { shiftsLabel } from '@/components/tasks/shifts-label'
import HintTooltip from '@/components/utils/HintTooltip.vue'

import type { FeedTaskItem } from '@/client/types.gen'
import { statusVariant } from '@/lib/status'

defineProps<{
  tasks: FeedTaskItem[]
}>()

const emit = defineEmits<{
  delete: [task: FeedTaskItem]
  teamJoined: []
}>()

const { t } = useI18n()
const { formatDaySpan } = useFormatters()
const authStore = useAuthStore()
</script>

<template>
  <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
    <!-- The name's link covers the card; what else can be pressed lies above it (`z-10`). -->
    <Card
      v-for="task in tasks"
      :key="task.id"
      class="relative gap-4 py-5 transition-colors hover:bg-muted/50"
      :data-testid="`task-card-${task.id}`"
    >
      <CardHeader class="px-5">
        <div class="flex items-start justify-between gap-2">
          <CardTitle as="h2" class="min-w-0 text-lg leading-snug break-words">
            <RouterLink
              :to="{ name: 'task-detail', params: { eventId: task.id } }"
              class="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring"
            >
              {{ task.name }}
            </RouterLink>
          </CardTitle>
          <Badge v-if="task.can_manage" :variant="statusVariant(task.status)" class="mt-0.5">
            {{ t(`duties.tasks.statuses.${task.status ?? 'draft'}`) }}
          </Badge>
        </div>
        <CardDescription v-if="task.description" class="line-clamp-2 break-words">
          {{ task.description }}
        </CardDescription>
        <!-- Reserved for a team the viewer is not in -->
        <div v-if="task.locked_by_team && task.team_id && task.team_name" class="space-y-1 pt-1">
          <Badge variant="secondary" class="max-w-full" :data-testid="`task-team-badge-${task.id}`">
            <Lock aria-hidden="true" />
            <span class="truncate">{{ t('teamLocks.badge.only', { name: task.team_name }) }}</span>
          </Badge>
          <div>
            <TeamJoinButton
              :event-id="task.event_id"
              :team-id="task.team_id"
              :team-name="task.team_name"
              :requires-approval="task.team_requires_approval ?? true"
              :my-status="task.my_team_status"
              variant="link"
              size="sm"
              class="relative z-10 h-auto justify-start px-0 text-left text-xs font-semibold whitespace-normal max-md:min-h-11"
              @joined="emit('teamJoined')"
            />
          </div>
        </div>
      </CardHeader>
      <CardContent class="mt-auto px-5">
        <div class="flex items-end justify-between gap-2 text-sm text-muted-foreground">
          <div class="min-w-0 space-y-1">
            <p class="flex items-center gap-1.5">
              <CalendarDays class="size-3.5 shrink-0" aria-hidden="true" />
              <span>{{ formatDaySpan(task.start_date, task.end_date) }}</span>
            </p>
            <p v-if="task.location" class="flex items-center gap-1.5">
              <MapPin class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="truncate">{{ task.location }}</span>
            </p>
            <p
              class="flex items-center gap-1.5"
              :class="(task.open_shifts ?? 0) > 0 ? 'font-medium text-primary' : ''"
              :data-testid="`task-card-shifts-${task.id}`"
            >
              <UsersRound class="size-3.5 shrink-0" aria-hidden="true" />
              <span>{{ shiftsLabel(task, t) }}</span>
            </p>
          </div>
          <HintTooltip
            v-if="authStore.canManageEvent(task.event_id)"
            :label="t('duties.tasks.deleteNamed', { name: task.name })"
          >
            <Button
              variant="ghost"
              size="icon"
              class="relative z-10 size-8 max-md:-mr-3 max-md:-mb-2 max-md:size-11"
              :aria-label="t('duties.tasks.deleteNamed', { name: task.name })"
              @click="emit('delete', task)"
            >
              <Trash2 class="h-4 w-4 text-destructive" />
            </Button>
          </HintTooltip>
        </div>
      </CardContent>
    </Card>
  </div>
</template>
