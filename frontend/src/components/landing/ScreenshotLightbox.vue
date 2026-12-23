<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { ChevronLeftIcon, ChevronRightIcon, XIcon } from '@lucide/vue'
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  VisuallyHidden,
} from 'reka-ui'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import ShotMarks from '@/components/content/ShotMarks.vue'

import { type ScreenshotItem, useScreenshotSource } from '@/composables/useScreenshotSource'

/**
 * Full-screen viewer for the product screenshots on the public pages and the
 * pictures in the changelog.
 *
 * They are rendered at roughly a third of their captured width in the feature
 * rows, and on a phone the UI in them is unreadable, so each one opens here at
 * full size. Built on Reka's dialog primitives rather than the shadcn wrapper,
 * which is sized and padded for small dialogs and carries a hard-coded English
 * "Close" label.
 *
 * Reka handles the focus trap, Escape, scroll lock, and restoring focus to the
 * frame that opened it.
 */
const props = defineProps<{ items: ScreenshotItem[] }>()

/** Index of the open screenshot; `null` when the viewer is closed. */
const index = defineModel<number | null>('index', { required: true })

const { t } = useI18n()

const open = computed({
  get: () => index.value !== null,
  set: (value: boolean) => {
    if (!value) index.value = null
  },
})

const current = computed(() => (index.value === null ? null : (props.items[index.value] ?? null)))

const { src, onError } = useScreenshotSource(() => current.value?.name ?? '')

/** Below `sm`, where the picture has the full width and may be taller than the screen. */
const scrolls = useMediaQuery('(max-width: 639px)')

/** The mark being pointed at on the open screenshot. */
const active = ref<string | null>(null)

function step(delta: number) {
  if (index.value === null || props.items.length === 0) return
  index.value = (index.value + delta + props.items.length) % props.items.length
}

// Arrow keys walk the gallery. Bound while open only, and removed on close so
// the page's own key handling is untouched the rest of the time.
function onKey(event: KeyboardEvent) {
  if (event.key === 'ArrowRight') step(1)
  else if (event.key === 'ArrowLeft') step(-1)
}

// The content covers the whole screen, so Reka never sees a click outside it.
// Anything that is not the picture, its caption or a button counts as beside.
function closeBeside(event: MouseEvent) {
  if ((event.target as HTMLElement).closest('button, [data-picture], figcaption')) return
  index.value = null
}

const ROUND =
  'flex size-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:size-10'

watch(open, (isOpen) => {
  if (isOpen) window.addEventListener('keydown', onKey)
  else window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay
        class="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0"
      />
      <!-- A phone gets the picture at full width, scrolling where it is taller
           than the screen, with the arrows in a bar in reach of the thumb. From
           `sm` up the picture fits the screen and the arrows stand beside it. -->
      <DialogContent
        class="fixed inset-0 z-50 flex flex-col gap-3 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] focus:outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 sm:items-center sm:justify-center sm:p-8"
        @click="closeBeside"
      >
        <VisuallyHidden>
          <DialogTitle>{{ current?.alt || t('preauth.landing.lightbox.title') }}</DialogTitle>
          <DialogDescription>{{ t('preauth.landing.lightbox.hint') }}</DialogDescription>
        </VisuallyHidden>

        <button
          type="button"
          :class="ROUND"
          class="self-end sm:absolute sm:top-4 sm:right-4"
          :aria-label="t('preauth.landing.lightbox.close')"
          @click="index = null"
        >
          <XIcon class="size-5" />
        </button>

        <div
          class="grid min-h-0 w-full max-w-6xl flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 sm:flex-none sm:gap-x-4 sm:gap-y-4"
        >
          <button
            v-if="items.length > 1"
            type="button"
            :class="ROUND"
            class="col-start-1 row-start-2 sm:row-start-1"
            :aria-label="t('preauth.landing.lightbox.previous')"
            @click="step(-1)"
          >
            <ChevronLeftIcon class="size-5" />
          </button>

          <figure
            class="col-span-3 col-start-1 row-start-1 flex h-full min-h-0 min-w-0 flex-col sm:col-span-1 sm:col-start-2 sm:h-auto"
          >
            <!-- Keyed, so the next picture starts at its top. A tab stop where it
                 can scroll, for a keyboard on a page zoomed to a phone's width. -->
            <div
              :key="index ?? -1"
              :tabindex="scrolls ? 0 : undefined"
              class="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain rounded-lg focus-visible:outline-2 focus-visible:outline-white"
            >
              <!-- As wide as the picture, so the marks sit where they belong. -->
              <span
                v-if="current"
                data-picture
                class="relative m-auto block w-full shrink-0 overflow-hidden rounded-lg sm:w-auto sm:max-w-full"
              >
                <img
                  :src="current.src ?? src"
                  :alt="current.alt"
                  :width="current.src ? undefined : current.phone ? 780 : 1440"
                  :height="current.src ? undefined : current.phone ? 1688 : 900"
                  class="block h-auto w-full shadow-2xl sm:max-h-[75vh] sm:w-auto sm:max-w-full"
                  @error="onError"
                />
                <ShotMarks
                  v-if="current.marks?.length"
                  :marks="current.marks"
                  :active="active"
                  @point="active = $event"
                />
              </span>
            </div>
            <figcaption
              v-if="current?.caption"
              class="mx-auto mt-3 shrink-0 text-center text-sm text-white/80 sm:mt-4"
            >
              {{ current.caption }}
            </figcaption>
          </figure>

          <button
            v-if="items.length > 1"
            type="button"
            :class="ROUND"
            class="col-start-3 row-start-2 sm:row-start-1"
            :aria-label="t('preauth.landing.lightbox.next')"
            @click="step(1)"
          >
            <ChevronRightIcon class="size-5" />
          </button>

          <p
            v-if="items.length > 1"
            class="col-start-2 row-start-2 text-center text-xs text-white/70 tabular-nums"
          >
            {{
              t('preauth.landing.lightbox.counter', {
                current: (index ?? 0) + 1,
                total: items.length,
              })
            }}
          </p>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
