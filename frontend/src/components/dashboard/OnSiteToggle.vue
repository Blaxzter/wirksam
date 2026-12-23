<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import { MapPinCheck } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import Button from '@/components/ui/button/Button.vue'

import type { EventRead, OnSiteStatus } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { focusIsLost } from '@/lib/focus'
import { parseServerDate } from '@/lib/server-time'
import { durationParts } from '@/lib/staffing'

/**
 * "I'm on site and have time" on the dashboard, while the event runs.
 *
 * Availability is entered days ahead; on the day, this is the better signal.
 * It runs out by itself after the chosen time, and while it lasts the shift
 * suggestions and help calls count the member first. Hidden outside the
 * event's days, and for anyone who is not a member (the read answers 404).
 */
const props = defineProps<{
  event: EventRead | null
  now: Date
}>()

const { t, locale } = useI18n()
const { get, put, delete: del } = useAuthenticatedClient()

const OPTIONS = [60, 120, 240] as const

const status = ref<OnSiteStatus | null>(null)
const busy = ref(false)

/** Today, on the reader's calendar, is one of the event's days. */
const during = computed(() => {
  const e = props.event
  if (!e) return false
  const today = props.now.toLocaleDateString('sv-SE', { timeZone: e.timezone ?? undefined })
  return e.start_date <= today && today <= e.end_date
})

async function load() {
  status.value = null
  const e = props.event
  if (!e || !during.value) return
  try {
    const res = await get<{ data: OnSiteStatus }>({ url: `/events/${e.id}/on-site/me` })
    if (props.event?.id === e.id) status.value = res.data
  } catch {
    status.value = null
  }
}

watch(() => [props.event?.id, during.value], load, { immediate: true })

const until = computed(() => parseServerDate(status.value?.on_site_until ?? null))
const active = computed(() => !!until.value && until.value > props.now)
const untilText = computed(() =>
  until.value
    ? until.value.toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })
    : '',
)

function optionLabel(m: number): string {
  const { value, unit } = durationParts(m)
  return t(`staffing.help.duration.${unit}`, { n: value })
}

const section = useTemplateRef<HTMLElement>('section')

/**
 * The pressed button is disabled while saving and then replaced, either of
 * which drops its focus. Back to it when it is still there, else to the first
 * of those that came instead. Nothing had focus when nothing gets it back.
 */
async function refocus(pressed: Element | null) {
  await nextTick()
  if (!focusIsLost()) return
  const target = pressed?.isConnected ? pressed : section.value?.querySelector('button')
  if (target instanceof HTMLElement) target.focus({ preventScroll: true })
}

async function set(minutes: number) {
  const e = props.event
  if (!e) return
  const pressed = document.activeElement
  busy.value = true
  try {
    const res = await put<{ data: OnSiteStatus }>({
      url: `/events/${e.id}/on-site/me`,
      body: { minutes },
    })
    status.value = res.data
    toast.success(t('staffing.onSite.saved'))
  } catch (error) {
    toastApiError(error)
  } finally {
    busy.value = false
  }
  await refocus(pressed)
}

async function clear() {
  const e = props.event
  if (!e) return
  const pressed = document.activeElement
  busy.value = true
  try {
    await del({ url: `/events/${e.id}/on-site/me` })
    status.value = { on_site_until: null }
  } catch (error) {
    toastApiError(error)
  } finally {
    busy.value = false
  }
  await refocus(pressed)
}
</script>

<template>
  <section
    v-if="status && during"
    ref="section"
    class="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-4"
    :class="active ? 'border-primary/40' : ''"
    data-testid="dashboard-on-site"
  >
    <span
      class="flex size-10 shrink-0 items-center justify-center rounded-xl"
      :class="active ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'"
      aria-hidden="true"
    >
      <MapPinCheck class="size-5" />
    </span>
    <div class="min-w-0 flex-1">
      <p class="font-semibold">
        {{
          active ? t('staffing.onSite.active', { time: untilText }) : t('staffing.onSite.prompt')
        }}
      </p>
      <p class="text-sm text-muted-foreground">
        {{ active ? t('staffing.onSite.activeHint') : t('staffing.onSite.hint') }}
      </p>
    </div>
    <!-- On a phone the buttons get a row of their own: beside them the text was
         left a column of one word per line. The page is the container. -->
    <Button
      v-if="active"
      variant="outline"
      class="w-full @xl:w-auto"
      :disabled="busy"
      data-testid="btn-on-site-clear"
      @click="clear"
    >
      {{ t('staffing.onSite.clear') }}
    </Button>
    <div
      v-else
      class="flex w-full gap-1.5 @xl:w-auto"
      role="group"
      :aria-label="t('staffing.onSite.forHowLong')"
    >
      <Button
        v-for="m in OPTIONS"
        :key="m"
        variant="outline"
        class="h-10 flex-1 px-3 @xl:h-8 @xl:flex-none"
        :disabled="busy"
        :data-testid="`btn-on-site-${m}`"
        @click="set(m)"
      >
        {{ optionLabel(m) }}
      </Button>
    </div>
  </section>
</template>
