<script setup lang="ts">
/**
 * In place of the open shifts, and of the "nothing booked yet" card above
 * them, while the event has no published task at all.
 *
 * "Everything is covered" is the right word for a full plan and the wrong one
 * for a plan nobody has written yet, which is where every new event starts.
 * Whoever runs the event gets the next step; everybody else is told there is
 * nothing to sign up for so far.
 */
import { computed } from 'vue'

import { ListChecks, Plus, UserPlus } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { Button } from '@/components/ui/button'

const props = defineProps<{
  eventId: string
  canManage: boolean
  /** The organiser's unpublished tasks; 0 for everybody else. */
  draftCount: number
}>()

const { t } = useI18n()

const state = computed(() => {
  if (!props.canManage) return 'member'
  return props.draftCount > 0 ? 'drafts' : 'organiser'
})
</script>

<template>
  <section
    data-testid="dashboard-empty-plan"
    aria-labelledby="dashboard-empty-plan-title"
    class="flex flex-col items-center rounded-2xl border border-dashed px-4 py-8 text-center @4xl:rounded-[18px]"
  >
    <h2 id="dashboard-empty-plan-title" class="text-[17px] font-bold @4xl:text-lg">
      {{ t(`dashboard.home.emptyPlan.${state}.title`) }}
    </h2>
    <p class="mt-1 max-w-prose text-sm text-muted-foreground">
      {{ t(`dashboard.home.emptyPlan.${state}.body`) }}
    </p>
    <!-- Full width under each other on a phone, side by side with room. -->
    <div v-if="canManage" class="mt-5 flex w-full flex-col gap-2.5 @xl:w-auto @xl:flex-row">
      <Button v-if="draftCount > 0" as-child class="h-11 rounded-xl font-semibold">
        <RouterLink data-testid="btn-empty-plan-drafts" :to="{ name: 'tasks' }">
          <ListChecks aria-hidden="true" />
          {{ t('dashboard.home.emptyPlan.toTasks') }}
        </RouterLink>
      </Button>
      <Button v-else as-child class="h-11 rounded-xl font-semibold">
        <RouterLink data-testid="btn-empty-plan-task" :to="{ name: 'task-create' }">
          <Plus aria-hidden="true" />
          {{ t('dashboard.home.emptyPlan.createTask') }}
        </RouterLink>
      </Button>
      <Button as-child variant="outline" class="h-11 rounded-xl font-semibold">
        <RouterLink
          data-testid="btn-empty-plan-invite"
          :to="{ name: 'event-settings', params: { eventId }, query: { tab: 'people' } }"
        >
          <UserPlus aria-hidden="true" />
          {{ t('dashboard.home.emptyPlan.invite') }}
        </RouterLink>
      </Button>
    </div>
  </section>
</template>
