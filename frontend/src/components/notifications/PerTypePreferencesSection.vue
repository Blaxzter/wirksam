<script setup lang="ts">
import { type Component, computed } from 'vue'

import { Mail, MessageCircle, Smartphone } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import type { NotificationType } from '@/stores/notification'

import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'

type Channel = 'email' | 'push' | 'telegram'

const props = defineProps<{
  groupedTypes: Record<string, NotificationType[]>
  preferences: Map<string, { email: boolean; push: boolean; telegram: boolean }>
  /** The channels this person can be reached on; each one is a column. */
  channels: string[]
  /** Channels switched off as a whole: their column cannot be changed. */
  channelsOff?: string[]
}>()

const emit = defineEmits<{
  'set-preference': [typeId: string, channel: Channel, value: boolean]
}>()

const { t } = useI18n()

const CHANNELS: { id: Channel; icon: Component }[] = [
  { id: 'email', icon: Mail },
  { id: 'push', icon: Smartphone },
  { id: 'telegram', icon: MessageCircle },
]

const columns = computed(() => CHANNELS.filter((c) => props.channels.includes(c.id)))

const categoryLabels: Record<string, string> = {
  booking: 'notifications.categories.booking',
  shift: 'notifications.categories.shift',
  task: 'notifications.categories.task',
  event: 'notifications.categories.event',
  help: 'notifications.categories.help',
  admin: 'notifications.categories.admin',
  user: 'notifications.categories.user',
}

function getCategoryLabel(category: string): string {
  const key = categoryLabels[category]
  return key ? t(key) : category
}

function getPreference(typeId: string) {
  return props.preferences.get(typeId) || { email: true, push: true, telegram: false }
}

function typeName(type: NotificationType): string {
  return t(`notifications.types.${type.code}.name`, type.name)
}
</script>

<template>
  <div>
    <Card v-for="(categoryTypes, category) in groupedTypes" :key="category" class="my-6">
      <CardHeader>
        <CardTitle>{{ getCategoryLabel(category as string) }}</CardTitle>
      </CardHeader>
      <CardContent class="space-y-0">
        <!-- Column headers. Hidden from screen readers: every switch below
             names its notification and its channel itself. -->
        <div
          class="text-muted-foreground mb-3 flex items-center gap-2 sm:gap-4 text-xs font-medium"
          aria-hidden="true"
        >
          <div class="min-w-0 flex-1" />
          <div
            v-for="column in columns"
            :key="column.id"
            class="flex w-10 sm:w-24 items-center justify-center gap-1"
          >
            <component :is="column.icon" class="h-3.5 w-3.5 shrink-0" />
            <span class="hidden sm:inline">{{ t(`notifications.channels.${column.id}`) }}</span>
          </div>
        </div>

        <Separator />

        <div
          v-for="type in categoryTypes as NotificationType[]"
          :key="type.id"
          class="flex items-center gap-2 sm:gap-4 py-3"
        >
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium">{{ typeName(type) }}</p>
            <p v-if="type.description" class="text-muted-foreground text-xs">
              {{ t(`notifications.types.${type.code}.description`, type.description) }}
            </p>
            <Badge v-if="type.is_admin_only" variant="secondary" class="mt-1 text-[10px]">
              {{ t('notifications.adminOnly') }}
            </Badge>
          </div>
          <div v-for="column in columns" :key="column.id" class="flex w-10 sm:w-24 justify-center">
            <Switch
              :model-value="getPreference(type.id)[column.id]"
              :disabled="channelsOff?.includes(column.id)"
              :aria-label="`${typeName(type)}: ${t(`notifications.channels.${column.id}`)}`"
              :data-testid="`preference-${type.code}-${column.id}`"
              @update:model-value="(v: boolean) => emit('set-preference', type.id, column.id, v)"
            />
          </div>
        </div>
      </CardContent>
    </Card>
  </div>
</template>
