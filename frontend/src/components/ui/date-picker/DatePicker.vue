<script setup lang="ts">
import { computed, ref, useAttrs, useId } from 'vue'

import type { DateValue } from '@internationalized/date'
import { DateFormatter, getLocalTimeZone } from '@internationalized/date'
import { CalendarIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import Button from '@/components/ui/button/Button.vue'
import { Calendar, type MarkerVariant } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

import { cn } from '@/lib/utils'

/**
 * `id`, `aria-label`, `aria-labelledby`, `aria-describedby`, `aria-invalid` and
 * anything else land on the button, the control that takes focus. Give it a name
 * with `<Label for>` or one of the first two.
 */
defineOptions({ inheritAttrs: false })

const model = defineModel<DateValue>()

defineProps<{
  placeholder?: string
  minValue?: DateValue
  maxValue?: DateValue
  highlight?: DateValue
  /** Set of ISO date strings (YYYY-MM-DD) to show dot indicators on */
  markedDays?: Set<string>
  /** Map of ISO date strings to marker variants for colored dots */
  markers?: Map<string, MarkerVariant>
}>()

const { t, locale } = useI18n()
const attrs = useAttrs()

const open = ref(false)

const df = computed(() => new DateFormatter(locale.value, { dateStyle: 'medium' }))

const displayText = computed(() =>
  model.value ? df.value.format(model.value.toDate(getLocalTimeZone())) : undefined,
)

/**
 * A label replaces the button's own text as its name, and the chosen date with
 * it, so the date is read out as the description.
 */
const valueId = useId()
const describedBy = computed(() => {
  const given = attrs['aria-describedby'] as string | undefined
  const labelled = attrs.id || attrs['aria-label'] || attrs['aria-labelledby']
  return [labelled && valueId, given].filter(Boolean).join(' ') || undefined
})

/** The chosen day clicked again comes as `undefined`: it confirms the day, it does not clear it. */
function onSelect(value: DateValue | undefined) {
  if (value) model.value = value
  open.value = false
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        variant="outline"
        v-bind="$attrs"
        :aria-describedby="describedBy"
        :class="
          cn(
            // The outline of a field, which it is, not of a button.
            'border-input w-full min-w-0 justify-start text-left font-normal',
            !model && 'text-muted-foreground',
            $attrs.class as string,
          )
        "
      >
        <CalendarIcon class="h-4 w-4 shrink-0 sm:mr-2" />
        <span :id="valueId" class="truncate">{{
          displayText ?? placeholder ?? t('duties.tasks.pickDate')
        }}</span>
      </Button>
    </PopoverTrigger>
    <PopoverContent class="w-auto p-0">
      <Calendar
        :model-value="model"
        layout="month-and-year"
        :locale="locale"
        :min-value="minValue"
        :max-value="maxValue"
        :highlight="highlight"
        :marked-days="markedDays"
        :markers="markers"
        @update:model-value="onSelect"
      />
    </PopoverContent>
  </Popover>
</template>
