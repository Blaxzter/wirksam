<script lang="ts" setup>
import { computed } from 'vue'

import { useMediaQuery } from '@vueuse/core'
import { Toaster as Sonner, type ToasterProps } from 'vue-sonner'

import { RESPONSIVE_DIALOG_MOBILE_QUERY } from '@/components/ui/responsive-dialog/utils'

const props = defineProps<ToasterProps>()

/**
 * On a phone the bottom of the screen belongs to the tab bar and to a sheet's
 * buttons, which are what people need next, so messages come in at the top
 * there. The same line as the one those two appear at. An explicit `position`
 * still wins.
 */
const isPhone = useMediaQuery(RESPONSIVE_DIALOG_MOBILE_QUERY)
const position = computed(() => props.position ?? (isPhone.value ? 'top-center' : undefined))

/**
 * Below the page's header, whose way back and account menu must stay in reach,
 * and below the demo bar. Signed-out pages set no height; theirs is as tall.
 */
const BELOW_HEADER = 'var(--demo-banner-height, 0px) + var(--app-header-height, 4rem) + 0.5rem'

// vue-sonner takes `mobileOffset` up to 600 px, and only there adds the safe
// area itself.
const offset = computed(
  () =>
    props.offset ??
    (isPhone.value ? { top: `calc(${BELOW_HEADER} + env(safe-area-inset-top, 0px))` } : undefined),
)
const mobileOffset = computed(() => props.mobileOffset ?? { top: `calc(${BELOW_HEADER})` })
</script>

<template>
  <Sonner
    class="toaster group"
    v-bind="{ ...props, position, offset, mobileOffset }"
    :style="{
      '--normal-bg': 'var(--popover)',
      '--normal-text': 'var(--popover-foreground)',
      '--normal-border': 'var(--border)',
    }"
  />
</template>
