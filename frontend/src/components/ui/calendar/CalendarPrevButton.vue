<script lang="ts" setup>
import type { HTMLAttributes } from 'vue'

import { reactiveOmit } from '@vueuse/core'
import { ChevronLeft } from '@lucide/vue'
import type { CalendarPrevProps } from 'reka-ui'
import { CalendarPrev, useForwardProps } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { buttonVariants } from '@/components/ui/button'

import { cn } from '@/lib/utils'

const props = defineProps<CalendarPrevProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = reactiveOmit(props, 'class')

const forwardedProps = useForwardProps(delegatedProps)

const { t } = useI18n()
</script>

<template>
  <CalendarPrev
    data-slot="calendar-prev-button"
    :aria-label="t('utils.calendar.previousMonth')"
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
      <ChevronLeft class="size-4" />
    </slot>
  </CalendarPrev>
</template>
