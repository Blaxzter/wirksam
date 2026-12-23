<script setup lang="ts">
/**
 * What stands around a sheet on screen and never on paper: the way back, the
 * display options and "Print". Beside the sheet on a desktop, so an option's
 * effect is in view. Below that a bar at the bottom, with the options in a
 * sheet of their own that stays closed until it is wanted.
 */
import { nextTick, ref, useTemplateRef } from 'vue'

import { ArrowLeft, Printer, SlidersHorizontal } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { type RouteLocationRaw, useRouter } from 'vue-router'

import Button from '@/components/ui/button/Button.vue'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'

const props = withDefaults(
  defineProps<{
    /** Disable print button (e.g. while loading) */
    disabled?: boolean
    /** Where "Back" leads when the page was opened on its own, as from a link. */
    backTo: RouteLocationRaw
    /** The sheet has display options, in the default slot. */
    hasOptions?: boolean
  }>(),
  { hasOptions: true },
)

const emit = defineEmits<{
  print: []
}>()

defineSlots<{
  /** The display options. */
  default?: () => unknown
  /** What has to be seen without opening anything: a list that is not open. */
  status?: () => unknown
}>()

const { t } = useI18n()
const router = useRouter()

/** Below the width from which the views leave room beside the sheet (`lg:` on their root). */
const asBar = useMediaQuery('(max-width: 1023px)')
const optionsOpen = ref(false)

const printButton = useTemplateRef<{ $el: HTMLElement }>('printButton')

function back() {
  if (window.history.state?.back) router.back()
  else void router.push(props.backTo)
}

/**
 * For a page whose control in the panel went away, as a list's fix in it does.
 * A tick first: the page may enable the button in the same update.
 */
async function focusPrint() {
  await nextTick()
  printButton.value?.$el.focus()
}

defineExpose({ focusPrint })
</script>

<template>
  <aside
    v-if="!asBar"
    class="no-print sticky top-4 flex max-h-[calc(100dvh-2rem)] w-64 shrink-0 flex-col gap-3 rounded-lg border bg-card p-3 shadow-sm"
    :aria-label="t('print.printButton')"
  >
    <Button variant="outline" size="sm" class="shrink-0" data-testid="print-back" @click="back">
      <ArrowLeft aria-hidden="true" />
      {{ t('common.actions.back') }}
    </Button>
    <slot name="status" />
    <div
      v-if="hasOptions"
      role="group"
      aria-labelledby="print-options-title"
      class="flex min-h-0 flex-col gap-2"
    >
      <p id="print-options-title" class="shrink-0 text-sm font-semibold">
        {{ t('print.toolbar.title') }}
      </p>
      <!-- The padding leaves room for a checkbox's focus ring. -->
      <div class="-mx-1 min-h-0 overflow-y-auto px-1 pb-1">
        <slot />
      </div>
    </div>
    <Button ref="printButton" class="shrink-0" :disabled="disabled" @click="emit('print')">
      <Printer aria-hidden="true" />
      {{ t('print.printButton') }}
    </Button>
  </aside>

  <aside
    v-else
    class="no-print fixed inset-x-0 bottom-0 z-40 space-y-2 border-t bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg"
    :aria-label="t('print.printButton')"
  >
    <slot name="status" />
    <div class="mx-auto flex max-w-md gap-2">
      <Button variant="outline" class="px-3" data-testid="print-back" @click="back">
        <ArrowLeft aria-hidden="true" />
        {{ t('common.actions.back') }}
      </Button>
      <Button
        v-if="hasOptions"
        variant="outline"
        class="min-w-0 flex-1 px-3"
        aria-haspopup="dialog"
        data-testid="print-options"
        @click="optionsOpen = true"
      >
        <SlidersHorizontal aria-hidden="true" />
        {{ t('print.toolbar.options') }}
      </Button>
      <Button
        ref="printButton"
        class="min-w-0 flex-1 px-3"
        :disabled="disabled"
        @click="emit('print')"
      >
        <Printer aria-hidden="true" />
        {{ t('print.printButton') }}
      </Button>
    </div>

    <ResponsiveDialog v-model:open="optionsOpen">
      <ResponsiveDialogContent
        class="no-print"
        dialog-class="sm:max-w-sm"
        :aria-describedby="undefined"
        keep-keyboard-closed
      >
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{{ t('print.toolbar.title') }}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody class="pb-6">
          <slot />
        </ResponsiveDialogBody>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  </aside>
</template>
