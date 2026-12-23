<script lang="ts" setup>
import type { HTMLAttributes } from 'vue'

import { reactiveOmit } from '@vueuse/core'
import { ChevronRight } from '@lucide/vue'
import type { CalendarNextProps } from 'reka-ui'
import { CalendarNext, useForwardProps } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { buttonVariants } from '@/components/ui/button'

import { cn } from '@/lib/utils'

const props = defineProps<CalendarNextProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = reactiveOmit(props, 'class')

const forwardedProps = useForwardProps(delegatedProps)

const { t } = useI18n()
</script>

<template>
  <CalendarNext
    data-slot="calendar-next-button"
    :aria-label="t('utils.calendar.nextMonth')"
    :class="
      cn(
        buttonVariants({ variant: 'outline' }),
        'size-7 bg-transparent p-0 opacity-50 hover:opacity-100',
        props.class,
      )
    "
    v-bind="forwardedProps"
  >
    <slot>
      <ChevronRight class="size-4" />
    </slot>
  </CalendarNext>
</template>
