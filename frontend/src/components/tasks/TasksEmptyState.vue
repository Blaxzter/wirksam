<script setup lang="ts">
/**
 * Why the list is empty and the way on: a search or filter that let nothing
 * through, a plan nobody has filled yet (organisers), or nothing to sign up
 * for at the moment (everyone else, whose list leaves out full tasks).
 */
import { computed } from 'vue'

import { ClipboardList, Plus, RotateCcw, SearchX } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import Button from '@/components/ui/button/Button.vue'

const props = defineProps<{
  /** A search or a filter is on. */
  narrowed: boolean
  search: string
  canCreate: boolean
}>()

const emit = defineEmits<{
  clear: []
  create: []
}>()

const { t } = useI18n()

const content = computed(() => {
  if (props.narrowed) {
    const search = props.search.trim()
    return {
      title: search
        ? t('duties.tasks.emptyState.searchTitle', { search })
        : t('duties.tasks.emptyState.filteredTitle'),
      text: t('duties.tasks.emptyState.narrowedText'),
    }
  }
  return props.canCreate
    ? {
        title: t('duties.tasks.emptyState.organiserTitle'),
        text: t('duties.tasks.emptyState.organiserText'),
      }
    : {
        title: t('duties.tasks.emptyState.volunteerTitle'),
        text: t('duties.tasks.emptyState.volunteerText'),
      }
})
</script>

<template>
  <div
    class="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-12 text-center"
    data-testid="tasks-empty"
  >
    <component
      :is="narrowed ? SearchX : ClipboardList"
      class="size-8 text-muted-foreground"
      aria-hidden="true"
    />
    <div class="max-w-md space-y-1" role="status">
      <h2 class="font-semibold break-words">{{ content.title }}</h2>
      <p class="text-sm text-muted-foreground">{{ content.text }}</p>
    </div>
    <Button
      v-if="narrowed"
      variant="outline"
      class="max-sm:h-11"
      data-testid="btn-clear-search-and-filters"
      @click="emit('clear')"
    >
      <RotateCcw class="size-4" />
      {{ t('duties.tasks.emptyState.clear') }}
    </Button>
    <Button
      v-else-if="canCreate"
      class="max-sm:h-11"
      data-testid="btn-create-first-task"
      @click="emit('create')"
    >
      <Plus class="size-4" />
      {{ t('duties.tasks.emptyState.create') }}
    </Button>
  </div>
</template>
