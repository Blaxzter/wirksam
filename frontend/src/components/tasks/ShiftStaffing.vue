<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import { CircleCheck, Clock, Send, UserCheck, UserPlus, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { avatarUrlFor } from '@/composables/useAvatarUrl'
import { useFormatters } from '@/composables/useFormatters'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import Button from '@/components/ui/button/Button.vue'

import EventMemberPicker from '@/components/events/EventMemberPicker.vue'

import type { ShiftCandidate, ShiftRequestRead } from '@/client/types.gen'
import { normalizeApiError, toastApiError } from '@/lib/api-errors'
import { initials } from '@/lib/format'
import { candidateReason, freeCandidates } from '@/lib/staffing'
import { focusHeading } from '@/lib/utils'

/**
 * "Who's free?" in the shift dialog, for the task's organisers.
 *
 * The event's members who are free for the shift by the availability they
 * entered (not on another shift, allowed by the task's team), best first:
 * those who said organisers may put them on shifts, then those with the
 * fewest hours booked. Each gets one button: *Put on shift* for someone open
 * for assignment, *Ask* for everyone else. Anyone else can be picked from the
 * search below, which says why someone cannot (already on it, on duty then).
 *
 * Organisers see only the verdict on a person's availability, never their
 * calendar.
 */
const props = defineProps<{
  shiftId: string
  /** Places still open; at 0 only the requests waiting for an answer show. */
  openPlaces: number
  compact?: boolean
}>()

const emit = defineEmits<{
  /** Someone was put on the shift: the roster needs reloading. */
  assigned: []
}>()

const { t, locale } = useI18n()
const { formatTimeRange } = useFormatters()
const { get, post, delete: del } = useAuthenticatedClient()

const candidates = ref<ShiftCandidate[]>([])
const requests = ref<ShiftRequestRead[]>([])
const loading = ref(false)
const busyUserId = ref<string | null>(null)
const showAll = ref(false)
/**
 * The search opens on request: in the dialog, a field there from the start
 * would take the dialog's first focus and drop its list open over the shift.
 */
const pickerOpen = ref(false)
const sheetOpen = ref(false)

async function openPicker() {
  pickerOpen.value = true
  // On a phone the picker is a full-screen sheet; elsewhere a field to type in.
  sheetOpen.value = true
  await nextTick()
  document.getElementById(`shift-staffing-pick-${props.shiftId}`)?.focus()
}

/** Shown before "Show all". */
const FIRST = 5

async function load() {
  loading.value = true
  const shiftId = props.shiftId
  try {
    const [c, r] = await Promise.all([
      get<{ data: ShiftCandidate[] }>({ url: `/shifts/${shiftId}/candidates` }),
      get<{ data: ShiftRequestRead[] }>({ url: `/shifts/${shiftId}/requests` }),
    ])
    if (props.shiftId !== shiftId) return
    candidates.value = c.data
    requests.value = r.data
  } catch {
    candidates.value = []
    requests.value = []
  } finally {
    loading.value = false
  }
}

watch(
  () => props.shiftId,
  () => {
    pickerOpen.value = false
    void load()
  },
  { immediate: true },
)

const free = computed(() => freeCandidates(candidates.value))
const shown = computed(() => (showAll.value ? free.value : free.value.slice(0, FIRST)))
const pending = computed(() => requests.value.filter((r) => r.status === 'pending'))

/** user id → why they cannot be picked, for the search below the list. */
const unavailable = computed<Record<string, string>>(() => {
  const out: Record<string, string> = {}
  for (const c of candidates.value) {
    const reason = candidateReason(c)
    if (reason === 'booked') out[c.user_id] = t('staffing.candidates.reason.booked')
    else if (reason === 'asked') out[c.user_id] = t('staffing.candidates.reason.asked')
    else if (reason === 'team') out[c.user_id] = t('staffing.candidates.reason.team')
    else if (reason === 'busy' && c.busy_with) {
      const when = formatTimeRange(c.busy_with.start_time, c.busy_with.end_time)
      const what = [c.busy_with.task_name ?? c.busy_with.title, when].filter(Boolean).join(' ')
      out[c.user_id] = t('staffing.candidates.reason.busy', { what })
    }
  }
  return out
})

/** Whether they have time, and what they have done so far: the reason to pick one over another. */
function coverageParts(c: ShiftCandidate): string[] {
  const parts = [t(`staffing.candidates.coverage.${c.coverage}`)]
  if (c.booked_minutes > 0) {
    const hours = Math.round((c.booked_minutes / 60) * 10) / 10
    parts.push(
      t('staffing.candidates.bookedHours', {
        h: hours.toLocaleString(locale.value),
      }),
    )
  }
  return parts
}

const avatarOf = (c: ShiftCandidate) =>
  avatarUrlFor({ id: c.user_id, avatar_etag: c.avatar_etag ?? null })

const nameOf = (c: { name?: string | null; email?: string | null }) => c.name || c.email || '?'

async function act(c: ShiftCandidate) {
  busyUserId.value = c.user_id
  try {
    if (c.open_for_assignment) {
      await post({ url: `/shifts/${props.shiftId}/assign`, body: { user_id: c.user_id } })
      toast.success(t('staffing.candidates.assigned', { name: nameOf(c) }))
      emit('assigned')
    } else {
      await post({ url: `/shifts/${props.shiftId}/requests`, body: { user_id: c.user_id } })
      toast.success(t('staffing.candidates.requestSent', { name: nameOf(c) }))
    }
    await load()
  } catch (error) {
    if (normalizeApiError(error).code === 'booking.already_exists') {
      toast.error(t('staffing.candidates.reason.booked'))
    } else {
      toastApiError(error)
    }
  } finally {
    busyUserId.value = null
  }
}

function pick(member: { user_id: string }) {
  const c = candidates.value.find((x) => x.user_id === member.user_id)
  if (c) void act(c)
}

async function withdraw(r: ShiftRequestRead) {
  busyUserId.value = r.user_id
  try {
    await del({ url: `/shift-requests/${r.id}` })
    toast.success(t('staffing.candidates.pending.withdrawn'))
    await load()
  } catch (error) {
    toastApiError(error)
  } finally {
    busyUserId.value = null
  }
}

// On a phone the search replaces the button that opened it only while its sheet
// is up. Back on close, so focus has somewhere to return to.
watch(sheetOpen, async (isOpen) => {
  if (isOpen || !props.compact || !pickerOpen.value) return
  pickerOpen.value = false
  await nextTick()
  askButton.value?.$el?.focus()
})

const title = useTemplateRef<HTMLElement>('title')
const askButton = useTemplateRef<{ $el?: HTMLElement }>('askButton')

/** Bring "Who has time?" into view, from the roster's row of free places. */
function show() {
  title.value?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  focusHeading(title.value)
}

defineExpose({ reload: load, show })
</script>

<template>
  <section
    data-testid="shift-staffing"
    aria-labelledby="shift-staffing-title"
    class="flex flex-col gap-2.5"
  >
    <template v-if="openPlaces > 0">
      <div class="flex flex-col gap-0.5">
        <h3 id="shift-staffing-title" ref="title" class="text-[17px] font-bold">
          {{ t('staffing.candidates.title') }}
        </h3>
        <p class="text-[13px] text-muted-foreground">{{ t('staffing.candidates.subtitle') }}</p>
      </div>

      <p v-if="loading && candidates.length === 0" class="py-2 text-sm text-muted-foreground">
        {{ t('common.states.loading') }}
      </p>
      <p
        v-else-if="free.length === 0"
        class="rounded-xl bg-muted/60 px-3.5 py-3 text-sm text-muted-foreground"
        data-testid="shift-staffing-none"
      >
        {{ t('staffing.candidates.none') }}
      </p>
      <ul v-else class="divide-y divide-border/70 rounded-2xl border bg-card">
        <li
          v-for="c in shown"
          :key="c.user_id"
          class="flex items-center gap-3 py-2.5 pr-2.5 pl-3.5"
          data-testid="shift-staffing-candidate"
        >
          <Avatar class="size-9 shrink-0">
            <AvatarImage v-if="avatarOf(c)" :src="avatarOf(c)!" alt="" />
            <AvatarFallback class="bg-accent text-xs font-bold text-accent-foreground">
              {{ initials(nameOf(c)) }}
            </AvatarFallback>
          </Avatar>
          <div class="min-w-0 flex-1">
            <p class="flex min-w-0 items-center gap-2">
              <span class="truncate text-[15px] font-semibold">{{ nameOf(c) }}</span>
              <span
                v-if="c.on_site"
                class="inline-flex shrink-0 items-center rounded-full bg-primary px-2 py-px text-xs font-bold text-primary-foreground"
                data-testid="candidate-on-site"
              >
                {{ t('staffing.candidates.onSite') }}
              </span>
              <span
                v-if="c.open_for_assignment"
                class="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/12 px-2 py-px text-xs font-bold text-primary"
              >
                <UserCheck class="size-3" aria-hidden="true" />
                <span :class="compact ? 'sr-only' : ''">
                  {{ t('staffing.candidates.openForAssignment') }}
                </span>
              </span>
            </p>
            <!-- Too long for a phone's row: a line each there, so the hours stay readable -->
            <p class="text-[13px] text-muted-foreground">
              <template v-if="compact">
                <span v-for="part in coverageParts(c)" :key="part" class="block">{{ part }}</span>
              </template>
              <template v-else>{{ coverageParts(c).join(' · ') }}</template>
            </p>
          </div>
          <span
            v-if="c.has_pending_request"
            class="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-muted-foreground"
          >
            <Clock class="size-3.5" aria-hidden="true" />
            {{ t('staffing.candidates.asked') }}
          </span>
          <Button
            v-else
            size="sm"
            :variant="c.open_for_assignment ? 'default' : 'outline'"
            class="shrink-0 rounded-lg"
            :disabled="busyUserId !== null"
            :data-testid="c.open_for_assignment ? 'btn-assign' : 'btn-ask'"
            @click="act(c)"
          >
            <CircleCheck v-if="c.open_for_assignment" class="size-4" aria-hidden="true" />
            <Send v-else class="size-4" aria-hidden="true" />
            {{
              c.open_for_assignment ? t('staffing.candidates.assign') : t('staffing.candidates.ask')
            }}
          </Button>
        </li>
      </ul>
      <Button
        v-if="free.length > FIRST"
        variant="ghost"
        size="sm"
        class="self-start"
        @click="showAll = !showAll"
      >
        {{
          showAll
            ? t('staffing.candidates.showFewer')
            : t('staffing.candidates.showAll', { n: free.length })
        }}
      </Button>

      <Button
        v-if="!pickerOpen"
        ref="askButton"
        variant="ghost"
        size="sm"
        class="self-start"
        data-testid="btn-ask-someone-else"
        @click="openPicker"
      >
        <UserPlus class="size-4" aria-hidden="true" />
        {{ t('staffing.candidates.someoneElse') }}
      </Button>
      <EventMemberPicker
        v-else
        v-model:sheet-open="sheetOpen"
        :members="candidates"
        :unavailable="unavailable"
        :label="t('staffing.candidates.someoneElse')"
        :placeholder="t('staffing.candidates.pickPlaceholder')"
        :input-id="`shift-staffing-pick-${shiftId}`"
        :disabled="busyUserId !== null"
        :empty-text="t('staffing.candidates.noMatch')"
        :action-hint="t('staffing.candidates.enterToAsk')"
        phone-sheet
        testid="shift-staffing-pick"
        @pick="pick"
      />
    </template>

    <div
      v-if="pending.length > 0"
      class="flex flex-col gap-1.5"
      data-testid="shift-staffing-pending"
    >
      <h4 class="text-xs font-bold tracking-[0.05em] text-muted-foreground uppercase">
        {{ t('staffing.candidates.pending.title') }}
      </h4>
      <ul class="flex flex-col gap-1">
        <li
          v-for="r in pending"
          :key="r.id"
          class="flex items-center gap-2 rounded-xl bg-muted/60 py-1.5 pr-1.5 pl-3 text-sm"
        >
          <Clock class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate font-medium">{{ r.user_name || '?' }}</span>
          <Button
            variant="ghost"
            size="sm"
            class="h-8 shrink-0"
            :disabled="busyUserId !== null"
            :aria-label="t('staffing.candidates.pending.withdrawFor', { name: r.user_name || '?' })"
            data-testid="btn-withdraw-request"
            @click="withdraw(r)"
          >
            <X class="size-4" aria-hidden="true" />
            {{ t('staffing.candidates.pending.withdraw') }}
          </Button>
        </li>
      </ul>
    </div>
  </section>
</template>
