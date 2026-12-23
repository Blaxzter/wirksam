<script setup lang="ts">
/**
 * A part of a page that could not be loaded, with a way to try again. It takes
 * the place of the empty state, which would claim there is nothing there.
 */
import { useI18n } from 'vue-i18n'

import { Button } from '@/components/ui/button'

defineProps<{ message: string }>()

const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()
</script>

<template>
  <div
    class="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-6 text-center text-sm"
    role="alert"
    data-testid="load-error"
  >
    <p class="max-w-sm text-muted-foreground">{{ message }}</p>
    <Button variant="outline" data-testid="load-error-retry" @click="emit('retry')">
      {{ t('common.errors.boundary.tryAgain') }}
    </Button>
  </div>
</template>
