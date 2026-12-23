<script setup lang="ts">
/**
 * "Could not be loaded" with a button to try again, where a platform page or
 * section would show its data. Give it the section's `data-testid`.
 */
import { useI18n } from 'vue-i18n'

import Button from '@/components/ui/button/Button.vue'

const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()
</script>

<template>
  <div
    role="alert"
    class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm"
  >
    <span>{{ t('adminPlatform.common.loadError') }}</span>
    <Button size="sm" variant="outline" @click="emit('retry')">
      {{ t('adminPlatform.common.retry') }}
    </Button>
  </div>
</template>
