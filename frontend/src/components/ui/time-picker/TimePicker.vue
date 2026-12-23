<script setup lang="ts">
import { computed, nextTick, ref, useAttrs, useId, watch, type HTMLAttributes } from 'vue'

import { Clock } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'

import { parseTimeInput } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * `id`, `aria-label`, `aria-labelledby`, `aria-describedby` and `aria-invalid`
 * land on the text field, the control that takes focus.
 */
defineOptions({ inheritAttrs: false })

const props = defineProps<{
  modelValue: string
  placeholder?: string
  class?: HTMLAttributes['class']
}>()

/** Only ever "HH:MM", or '' while the field holds no time. */
const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const { t } = useI18n()
const attrs = useAttrs()

const open = ref(false)
const listRef = ref<HTMLDivElement>()
const wrapperRef = ref<HTMLDivElement>()
const inputRef = ref<HTMLInputElement>()
const localValue = ref(props.modelValue)
/** What was typed is no time of day: said at the field, once it is left. */
const invalid = ref(false)
const errorId = useId()

/** The last value sent up, to tell our own echo from a change by the parent. */
let sent = props.modelValue

function send(value: string) {
  if (value === sent) return
  sent = value
  emit('update:modelValue', value)
}

watch(
  () => props.modelValue,
  (v) => {
    // Our own '' for half a time must not wipe what is being typed.
    if (v === sent) return
    sent = v
    localValue.value = v
    setInvalid(false)
  },
)

/** Also stops a native form from being sent with it (`setCustomValidity`). */
function setInvalid(value: boolean) {
  invalid.value = value
  inputRef.value?.setCustomValidity(value ? t('common.validation.invalidTime') : '')
}

const describedBy = computed(
  () =>
    [attrs['aria-describedby'], invalid.value && errorId].filter(Boolean).join(' ') || undefined,
)

// Generate time shifts in 30-minute increments
const timeShifts = (() => {
  const shifts: string[] = []
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 30) {
      shifts.push(`${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`)
    }
  }
  return shifts
})()

function selectTime(time: string) {
  localValue.value = time
  setInvalid(false)
  send(time)
  open.value = false
}

function onInput(e: Event) {
  const val = (e.target as HTMLInputElement).value
  localValue.value = val
  setInvalid(false)
  // Half a time ("9", "09:3") is empty for the form until it is finished, so
  // the time that was there before cannot be saved in its place.
  send(/^([01]\d|2[0-3]):[0-5]\d$/.test(val) ? val : '')
}

/** Leaving the field, or Enter: "9", "9:00" and "0900" become "09:00". */
function finishTyping() {
  const text = localValue.value.trim()
  const time = text ? parseTimeInput(text) : ''
  setInvalid(time === null)
  if (time === null) return
  localValue.value = time
  send(time)
}

function onEnter() {
  finishTyping()
  open.value = false
}

/**
 * Brings the chosen time (or the last one before it) into the middle of the
 * list. Scrolls the list itself: `scrollIntoView` would move the page as well.
 */
function scrollToSelected() {
  const list = listRef.value
  const index = timeShifts.filter((time) => time <= localValue.value).length - 1
  const row = list?.children[index] as HTMLElement | undefined
  if (!list || !row) return
  list.scrollTop +=
    row.getBoundingClientRect().top -
    list.getBoundingClientRect().top -
    (list.clientHeight - row.offsetHeight) / 2
}

// However it was opened: the focus handler below sets `open` directly.
watch(open, async (isOpen) => {
  if (!isOpen) return
  await nextTick()
  scrollToSelected()
})

function onInteractOutside(e: Event) {
  // Don't close if interaction is within our wrapper (e.g. the input)
  if (wrapperRef.value?.contains(e.target as Node)) {
    e.preventDefault()
  }
}

/**
 * Clicking the box anywhere outside the input (the clock icon, the padding)
 * hands focus to the input, whose focus handler opens the list. The wrapper
 * itself is only the popover anchor, not its trigger — see the template.
 */
function focusInput() {
  inputRef.value?.focus()
}
</script>

<template>
  <Popover v-model:open="open">
    <!--
      Anchor, not trigger: a PopoverTrigger forces aria-haspopup and
      aria-expanded onto whatever it wraps, and this wrapper is a plain div
      with no widget role, which may not carry them (axe aria-allowed-attr).
      Anchoring positions the list against the box without claiming semantics
      the div does not have; the input inside opens and closes the list.
    -->
    <PopoverAnchor as-child>
      <div
        ref="wrapperRef"
        :class="
          cn(
            'flex h-8 w-[5.5rem] items-center gap-1.5 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs transition-[color,box-shadow]',
            'focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px]',
            'has-aria-invalid:border-destructive has-aria-invalid:focus-within:ring-destructive/20 dark:has-aria-invalid:focus-within:ring-destructive/40',
            props.class,
          )
        "
        @click.prevent="focusInput"
      >
        <Clock class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <input
          ref="inputRef"
          type="text"
          autocomplete="off"
          v-bind="$attrs"
          :aria-invalid="invalid || ($attrs['aria-invalid'] as boolean | undefined)"
          :aria-describedby="describedBy"
          :value="localValue"
          :placeholder="placeholder ?? 'HH:MM'"
          class="w-full bg-transparent tabular-nums outline-none placeholder:text-muted-foreground"
          @input="onInput"
          @focus="open = true"
          @blur="finishTyping"
          @keydown.enter="onEnter"
          @click.stop
        />
      </div>
    </PopoverAnchor>
    <p v-if="invalid" :id="errorId" class="text-destructive text-xs">
      {{ t('common.validation.invalidTime') }}
    </p>
    <PopoverContent
      class="w-[var(--reka-popover-trigger-width)] min-w-28 p-1"
      align="start"
      @open-auto-focus.prevent
      @close-auto-focus.prevent
      @interact-outside="onInteractOutside"
    >
      <div ref="listRef" class="max-h-[12rem] overflow-y-auto">
        <button
          v-for="time in timeShifts"
          :key="time"
          type="button"
          :data-selected="time === modelValue"
          :class="
            cn(
              'w-full rounded-sm px-2 py-1 text-center text-sm tabular-nums hover:bg-accent hover:text-accent-foreground',
              time === modelValue &&
                'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground',
            )
          "
          @click="selectTime(time)"
        >
          {{ time }}
        </button>
      </div>
    </PopoverContent>
  </Popover>
</template>
