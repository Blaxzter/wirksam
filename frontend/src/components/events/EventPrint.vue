<script setup lang="ts">
import { List, Printer } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import Button from '@/components/ui/button/Button.vue'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

const props = defineProps<{
  eventId: string
}>()

const { t } = useI18n()
const router = useRouter()
</script>

<template>
  <div data-testid="section-print" class="space-y-3">
    <Card>
      <CardHeader>
        <CardTitle as="h2" class="flex items-center gap-2">
          <Printer class="h-5 w-5" />
          {{ t('print.printButton') }}
        </CardTitle>
        <CardDescription>
          {{ t('duties.events.detail.printDescription') }}
        </CardDescription>
      </CardHeader>
      <CardContent class="flex flex-col gap-2">
        <Button
          variant="outline"
          class="justify-start"
          @click="
            router.push({
              name: 'print-event',
              params: { eventId: props.eventId },
              query: { mode: 'overview' },
            })
          "
        >
          <List />
          {{ t('print.overview') }}
        </Button>
        <Button
          variant="outline"
          class="justify-start"
          @click="
            router.push({
              name: 'print-event',
              params: { eventId: props.eventId },
              query: { mode: 'all' },
            })
          "
        >
          <Printer />
          {{ t('print.allTasks') }}
        </Button>
      </CardContent>
    </Card>
  </div>
</template>
