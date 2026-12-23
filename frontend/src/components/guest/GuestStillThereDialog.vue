<script setup lang="ts">
/**
 * "Still there?", before the done step starts over for the next person: a
 * countdown somebody on their own phone can stop, and a tablet left at the
 * stand runs through by itself.
 *
 * The seconds are in the description, which is read out once as the dialog
 * opens; they are no live region, or a screen reader would count along.
 *
 * With a link the guest has not saved yet (`linkAtStake`), the seconds run only
 * while the page is on screen: a phone put away for a moment must not lose the
 * only way back to the sign-up. The count then starts again on return.
 */
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import { useI18n } from 'vue-i18n'

import { Button } from '@/components/ui/button'
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'

import { IDLE_WARNING_S } from '@/lib/guest-signup'

const props = defineProps<{
  /** The page shows the guest's only link, and they have not saved it. */
  linkAtStake: boolean
}>()

/** Closing it any other way than "Start over" keeps the page. */
const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{ startOver: [] }>()

const { t } = useI18n()

const stay = useTemplateRef<{ $el: HTMLElement }>('stay')
const seconds = ref(IDLE_WARNING_S)
let timer: ReturnType<typeof setInterval> | undefined

/** The way that loses nothing takes focus, not the first button in the row. */
function focusStay(event: Event): void {
  event.preventDefault()
  stay.value?.$el.focus()
}

function startOver(): void {
  open.value = false
  emit('startOver')
}

function tick(): void {
  if (props.linkAtStake && document.hidden) {
    seconds.value = IDLE_WARNING_S
    return
  }
  seconds.value -= 1
  if (seconds.value <= 0) startOver()
}

watch(
  open,
  (now) => {
    clearInterval(timer)
    if (!now) return
    seconds.value = IDLE_WARNING_S
    timer = setInterval(tick, 1000)
  },
  { immediate: true },
)

onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <ResponsiveDialog v-model:open="open">
    <ResponsiveDialogContent
      priority
      dialog-class="sm:max-w-md"
      data-testid="guest-still-there"
      @open-auto-focus="focusStay"
    >
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle class="text-lg font-bold">
          {{ t('guestSignup.done.stillThere.title') }}
        </ResponsiveDialogTitle>
        <ResponsiveDialogDescription class="tabular-nums">
          {{ t('guestSignup.done.stillThere.text', { n: seconds }, seconds) }}
          <template v-if="linkAtStake">{{ t('guestSignup.done.stillThere.linkLost') }}</template>
        </ResponsiveDialogDescription>
      </ResponsiveDialogHeader>
      <ResponsiveDialogFooter>
        <Button variant="outline" data-testid="btn-guest-start-over" @click="startOver">
          {{ t('guestSignup.done.stillThere.startOver') }}
        </Button>
        <Button ref="stay" data-testid="btn-guest-stay" @click="open = false">
          {{ t('guestSignup.done.stillThere.stay') }}
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>
