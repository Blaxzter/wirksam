<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { CalendarClock, LifeBuoy, MapPin } from '@lucide/vue'
import { useIntervalFn } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useFormatters } from '@/composables/useFormatters'

import Button from '@/components/ui/button/Button.vue'

import type { HelpRequestRead, MyShiftRequest } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'

/**
 * "For you" at the top of the dashboard: help calls from a stand that needs
 * people right now, and shifts organisers asked the user to take. Answering
 * here is the whole flow: *I'm coming* / *Take it* books the shift.
 *
 * Help calls come first, since they are about the next hour. The list is read
 * again every minute while open, so a call that filled up or ended drops out.
 * Nothing is drawn when there is nothing to answer.
 */
const emit = defineEmits<{
  /** A booking was made: the rest of the dashboard should re-read. */
  changed: []
}>()

const { t } = useI18n()
const { formatDateLabel, formatTimeRange } = useFormatters()
const { get, post } = useAuthenticatedClient()

const calls = ref<HelpRequestRead[]>([])
const requests = ref<MyShiftRequest[]>([])
const busy = ref<string | null>(null)

async function load() {
  try {
    const [c, r] = await Promise.all([
      get<{ data: HelpRequestRead[] }>({ url: '/help-requests/me' }),
      get<{ data: MyShiftRequest[] }>({ url: '/shift-requests/me' }),
    ])
    calls.value = c.data
    requests.value = r.data
  } catch {
    // The rest of the dashboard still works without this card.
  }
}

onMounted(load)
useIntervalFn(load, 60_000)

const empty = computed(() => calls.value.length === 0 && requests.value.length === 0)

async function answer(url: string, key: string, done: string, booked: boolean) {
  busy.value = key
  try {
    await post({ url })
    toast.success(done)
    await load()
    if (booked) emit('changed')
  } catch (error) {
    toastApiError(error)
    await load()
  } finally {
    busy.value = null
  }
}

const acceptCall = (c: HelpRequestRead) =>
  answer(`/help-requests/${c.id}/accept`, c.id, t('staffing.forYou.help.coming'), true)
const declineCall = (c: HelpRequestRead) =>
  answer(`/help-requests/${c.id}/decline`, c.id, t('staffing.forYou.thanks'), false)
const acceptRequest = (r: MyShiftRequest) =>
  answer(`/shift-requests/${r.id}/accept`, r.id, t('staffing.forYou.request.taken'), true)
const declineRequest = (r: MyShiftRequest) =>
  answer(`/shift-requests/${r.id}/decline`, r.id, t('staffing.forYou.thanks'), false)

const until = (c: HelpRequestRead) => (c.end_time ?? '').slice(0, 5)

function when(r: MyShiftRequest): string {
  const date = formatDateLabel(r.shift.date, { weekday: 'short', day: 'numeric', month: 'short' })
  const time = formatTimeRange(r.shift.start_time, r.shift.end_time)
  return time ? `${date} · ${time}` : date
}
</script>

<template>
  <section
    v-if="!empty"
    aria-labelledby="for-you-title"
    class="flex flex-col gap-3"
    data-testid="dashboard-for-you"
  >
    <h2 id="for-you-title" class="text-lg font-bold">{{ t('staffing.forYou.title') }}</h2>

    <ul class="grid gap-3 @3xl:grid-cols-2">
      <li
        v-for="c in calls"
        :key="c.id"
        class="flex flex-col gap-3 rounded-2xl border-2 border-destructive/40 bg-card p-4"
        data-testid="for-you-help-call"
      >
        <div class="flex items-start gap-3">
          <span
            class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive/12 text-destructive"
            aria-hidden="true"
          >
            <LifeBuoy class="size-5" />
          </span>
          <div class="min-w-0 flex-1">
            <p class="font-bold">
              {{ t('staffing.forYou.help.title', { task: c.task_name }) }}
            </p>
            <p class="text-sm text-muted-foreground">
              {{
                t(
                  'staffing.forYou.help.body',
                  {
                    name: c.requested_by_name || t('staffing.someone'),
                    n: c.needed - c.confirmed_count,
                    until: until(c),
                  },
                  c.needed - c.confirmed_count,
                )
              }}
            </p>
            <p v-if="c.location" class="mt-1 flex items-center gap-1 text-sm">
              <MapPin class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="truncate">{{ c.location }}</span>
            </p>
            <p v-if="c.message" class="mt-2 rounded-lg bg-muted/60 px-3 py-2 text-sm">
              {{ c.message }}
            </p>
          </div>
        </div>
        <p
          v-if="c.my_response === 'accepted'"
          class="text-sm font-semibold text-primary"
          data-testid="for-you-help-coming"
        >
          {{ t('staffing.forYou.help.youAreComing') }}
        </p>
        <p v-else-if="c.state === 'filled'" class="text-sm text-muted-foreground">
          {{ t('staffing.forYou.help.filled') }}
        </p>
        <div v-else class="flex gap-2">
          <Button
            class="flex-1"
            :disabled="busy !== null"
            data-testid="btn-help-accept"
            @click="acceptCall(c)"
          >
            {{ t('staffing.forYou.help.accept') }}
          </Button>
          <Button
            variant="outline"
            class="flex-1"
            :disabled="busy !== null"
            data-testid="btn-help-decline"
            @click="declineCall(c)"
          >
            {{ t('staffing.forYou.help.decline') }}
          </Button>
        </div>
      </li>

      <li
        v-for="r in requests"
        :key="r.id"
        class="flex flex-col gap-3 rounded-2xl border bg-card p-4"
        data-testid="for-you-shift-request"
      >
        <div class="flex items-start gap-3">
          <span
            class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary"
            aria-hidden="true"
          >
            <CalendarClock class="size-5" />
          </span>
          <div class="min-w-0 flex-1">
            <p class="font-bold">{{ r.shift.task_name }}</p>
            <p class="text-sm tabular-nums">{{ when(r) }}</p>
            <p class="text-sm text-muted-foreground">
              {{
                t('staffing.forYou.request.body', {
                  name: r.requested_by_name || t('staffing.someone'),
                })
              }}
            </p>
            <p v-if="r.message" class="mt-2 rounded-lg bg-muted/60 px-3 py-2 text-sm">
              {{ r.message }}
            </p>
          </div>
        </div>
        <p v-if="r.shift.open_places === 0" class="text-sm text-muted-foreground">
          {{ t('staffing.forYou.request.full') }}
        </p>
        <div class="flex gap-2">
          <Button
            class="flex-1"
            :disabled="busy !== null || r.shift.open_places === 0"
            data-testid="btn-request-accept"
            @click="acceptRequest(r)"
          >
            {{ t('staffing.forYou.request.accept') }}
          </Button>
          <Button
            variant="outline"
            class="flex-1"
            :disabled="busy !== null"
            data-testid="btn-request-decline"
            @click="declineRequest(r)"
          >
            {{ t('staffing.forYou.request.decline') }}
          </Button>
        </div>
      </li>
    </ul>
  </section>
</template>
