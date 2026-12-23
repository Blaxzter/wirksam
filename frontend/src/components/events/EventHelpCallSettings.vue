<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import Label from '@/components/ui/label/Label.vue'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

import type { EventRead } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'

/**
 * Who may send a help call from a task ("Ask for help", `events.help_requests`).
 *
 * A call adds a short extra shift and asks the members who are free right
 * then by their availability. Since that shift counts like any other, also
 * for vouchers, "Only the event admins" is the way to keep that lever with
 * them. Nothing is sent until "Save".
 */
type Mode = NonNullable<EventRead['help_requests']>

const props = defineProps<{ event: EventRead }>()
const emit = defineEmits<{ updated: [event: EventRead] }>()

const { t } = useI18n()
const { patch } = useAuthenticatedClient()
const authStore = useAuthStore()

const MODES: Mode[] = ['off', 'admins', 'in_charge', 'on_shift']

const saved = computed<Mode>(() => props.event.help_requests ?? 'in_charge')
const mode = ref<Mode>(saved.value)
const saving = ref(false)
watch(saved, (m) => (mode.value = m))
const dirty = computed(() => mode.value !== saved.value)
defineExpose({ dirty })

function setMode(value: unknown) {
  if (MODES.includes(value as Mode)) mode.value = value as Mode
}

async function save() {
  if (!dirty.value || saving.value) return
  saving.value = true
  try {
    const res = await patch<{ data: EventRead }>({
      url: `/events/${props.event.id}`,
      body: { help_requests: mode.value },
    })
    toast.success(t('staffing.settings.saved'))
    emit('updated', res.data)
    void authStore.refreshSelectedEvent(props.event.id)
  } catch (error) {
    toastApiError(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Card data-testid="section-event-help-calls">
    <CardHeader>
      <CardTitle id="help-calls-title" as="h2">
        {{ t('staffing.settings.title') }}
      </CardTitle>
      <CardDescription id="help-calls-hint">
        {{ t('staffing.settings.description') }}
      </CardDescription>
    </CardHeader>
    <CardContent class="space-y-4">
      <RadioGroup
        :model-value="mode"
        aria-labelledby="help-calls-title"
        aria-describedby="help-calls-hint"
        class="grid gap-3 sm:grid-cols-2"
        data-testid="help-calls-mode"
        @update:model-value="setMode"
      >
        <Label
          v-for="m in MODES"
          :key="m"
          :for="`help-calls-${m}`"
          class="flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 font-normal transition-colors has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 has-[[data-state=checked]]:ring-1 has-[[data-state=checked]]:ring-primary"
        >
          <RadioGroupItem
            :id="`help-calls-${m}`"
            :value="m"
            class="mt-0.5"
            :data-testid="`help-calls-${m}`"
          />
          <span class="space-y-1">
            <span class="block text-[15px] leading-snug font-bold">
              {{ t(`staffing.settings.modes.${m}.title`) }}
            </span>
            <span class="block text-[13px] leading-snug text-foreground/80">
              {{ t(`staffing.settings.modes.${m}.hint`) }}
            </span>
          </span>
        </Label>
      </RadioGroup>
      <div class="flex justify-end">
        <Button
          class="aria-disabled:opacity-50"
          :aria-disabled="!dirty || saving || undefined"
          data-testid="btn-save-help-calls"
          @click="save"
        >
          {{ saving ? t('common.states.saving') : t('common.actions.save') }}
        </Button>
      </div>
    </CardContent>
  </Card>
</template>
