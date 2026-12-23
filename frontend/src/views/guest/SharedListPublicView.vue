<script setup lang="ts">
/**
 * A shared list's public page, `/l/<code>`: pick a shift, say who you are,
 * done. No account, no sign-in, and nothing kept in the browser.
 *
 * Three steps on one page (list, form, done), each taking focus as it appears,
 * so a screen reader hears where it is. A paused or closed list shows that
 * instead, whichever step was open: the server may say so at any submit.
 *
 * The step is in the address (`?shift=<id>`, `?done`), so the phone's Back goes
 * from the form to the list, at the shift that was picked, instead of out of the
 * page. What was typed lives in the store and is there again on Forward. The
 * done step takes the form's place in the history: Back from it is the list too,
 * which then says that the guest is signed up and leads back to their link.
 *
 * A long list can be narrowed to one task, one day or the shifts with a place
 * left (`PublicShiftFilters`). A demo's list says so in the header, out of the
 * way of the shifts (`GuestDemoNotice`).
 */
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import {
  CheckIcon,
  CircleAlertIcon,
  CirclePauseIcon,
  InfoIcon,
  LinkIcon,
  LockIcon,
} from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { type LocationQueryRaw, type RouteLocationRaw, useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import { useAuthStore } from '@/stores/auth'
import { useGuestSignupStore } from '@/stores/guestSignup'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

import EventZoneHint from '@/components/events/EventZoneHint.vue'
import GuestDemoNotice from '@/components/guest/GuestDemoNotice.vue'
import GuestSignupDone from '@/components/guest/GuestSignupDone.vue'
import GuestSignupForm from '@/components/guest/GuestSignupForm.vue'
import GuestStateMessage from '@/components/guest/GuestStateMessage.vue'
import PublicListHeader from '@/components/guest/PublicListHeader.vue'
import PublicShiftFilters from '@/components/guest/PublicShiftFilters.vue'
import PublicShiftList from '@/components/guest/PublicShiftList.vue'

import type { PublicShift, PublicSignupResult } from '@/client/types.gen'
import {
  ALL_SHIFTS,
  NO_SHIFT_FILTER,
  type ShiftFilter,
  filterDays,
  listTasks,
} from '@/lib/guest-signup'
import { focusHeading } from '@/lib/utils'

type Step =
  | { kind: 'list' }
  | { kind: 'form'; shift: PublicShift; date: string }
  | { kind: 'done'; result: PublicSignupResult }

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const store = useGuestSignupStore()
const authStore = useAuthStore()

const page = useTemplateRef<HTMLElement>('page')
const header = useTemplateRef<InstanceType<typeof PublicListHeader>>('header')
const stateMessage = useTemplateRef<InstanceType<typeof GuestStateMessage>>('stateMessage')
const step = ref<Step>({ kind: 'list' })
const undoing = ref(false)

const code = computed(() => String(route.params.code ?? ''))
const list = computed(() => store.list)
/** Some shift on the list gives vouchers, which guests earn too. */
const earnsVouchers = computed(
  () => list.value?.days.some((day) => day.shifts.some((s) => (s.vouchers ?? 0) > 0)) ?? false,
)

/**
 * Somebody signed in who opens a list still signs up as a guest, and should
 * know that before they look for the shift in their account. Their details are
 * not filled in: on a tablet at the stand the account is the organiser's.
 */
const signedInName = computed(() =>
  authStore.isAuthenticated ? (authStore.profile?.name ?? null) : null,
)

const filter = ref<ShiftFilter>({ ...NO_SHIFT_FILTER })
const tasks = computed(() => listTasks(list.value?.days ?? []))
const dates = computed(() => (list.value?.days ?? []).map((day) => day.date))
const anyFull = computed(
  () => list.value?.days.some((day) => day.shifts.some((shift) => shift.full)) ?? false,
)
const shownDays = computed(() => filterDays(list.value?.days ?? [], filter.value))

// A reload may drop the task or day a filter names; the filter lets go of it.
watch([tasks, dates], () => {
  const { task, day } = filter.value
  if (task !== ALL_SHIFTS && !tasks.value.some((option) => option.id === task)) {
    filter.value = { ...filter.value, task: ALL_SHIFTS }
  }
  if (day !== ALL_SHIFTS && !dates.value.includes(day)) {
    filter.value = { ...filter.value, day: ALL_SHIFTS }
  }
})

function clearFilter(): void {
  filter.value = { ...NO_SHIFT_FILTER }
}

/** The guest has as many shifts as the list allows one person. */
const noMore = computed(() => store.last?.remaining === 0)

// ── The steps, and the address that names them ─────────────────────────────

/** This page with `step` in its address, and whatever else the link carried. */
function locationOf(step: LocationQueryRaw = {}): RouteLocationRaw {
  const query: LocationQueryRaw = { ...route.query }
  delete query.shift
  delete query.done
  return { path: route.path, query: { ...query, ...step } }
}

/** The step the address asks for, if there is such a step now; else the list. */
function stepFromAddress(): Step {
  const { shift: shiftId, done } = route.query
  if (done !== undefined && store.last) return { kind: 'done', result: store.last }
  if (typeof shiftId === 'string' && !store.taken.has(shiftId) && !noMore.value) {
    for (const day of list.value?.days ?? []) {
      const shift = day.shifts.find((s) => s.id === shiftId && !s.full)
      if (shift) return { kind: 'form', shift, date: day.date }
    }
  }
  return { kind: 'list' }
}

/** The shift last picked: where the list opens again. */
let pickedId: string | null = null
/** The next person starts at the top, not where the last one was. */
let fromTheTop = false

/**
 * Puts focus where the guest left the list: on their shift's button, or on the
 * shift where it has none any more. The router brings back the scroll position
 * once the list is on the page; the timeout lets it, and then sees to it that
 * the shift is in view, as something above it may have come or gone.
 */
async function backOnList(): Promise<void> {
  const top = fromTheTop
  fromTheTop = false
  await nextTick()
  const row = top
    ? null
    : page.value?.querySelector<HTMLElement>(`[data-shift-id="${pickedId ?? ''}"]`)
  const button = row?.querySelector<HTMLElement>('button:not(:disabled)')
  if (button) button.focus({ preventScroll: true })
  else if (row) focusHeading(row)
  else header.value?.focus()
  setTimeout(() => {
    if (row) row.scrollIntoView?.({ block: 'nearest' })
    else window.scrollTo({ top: 0 })
  })
}

function followAddress(): void {
  if (store.listState !== 'ready') return
  const before = step.value.kind
  const next = stepFromAddress()
  step.value = next
  if (next.kind === 'form') pickedId = next.shift.id
  if (next.kind !== 'list') {
    void nextTick(() => window.scrollTo({ top: 0 }))
    return
  }
  // A shift that has filled up since, or a reload that forgot the sign-up.
  if (route.query.shift !== undefined || route.query.done !== undefined) {
    void router.replace(locationOf())
  }
  if (before !== 'list') void backOnList()
}

watch([() => route.query.shift, () => route.query.done, () => store.listState], followAddress)

/** Back to the list: the entry before this one, unless the page was opened on a step. */
function showList(): void {
  const list = locationOf()
  if (window.history.state?.back === router.resolve(list).fullPath) router.back()
  else void router.replace(list)
}

function pick(shift: PublicShift): void {
  void router.push(locationOf({ shift: shift.id }))
}

/** In place of the form, which must not be sent a second time. */
function signedUp(): void {
  void router.replace(locationOf({ done: null }))
}

/** From the list back to the last sign-up, with the link to keep. */
function showSignup(): void {
  void router.push(locationOf({ done: null }))
}

async function undo(): Promise<void> {
  if (undoing.value) return
  undoing.value = true
  const undone = await store.undo()
  undoing.value = false
  if (!undone) return
  toast.success(t('guestSignup.done.undone'))
  showList()
}

/** The next person at a shared device starts afresh, filters included. */
function nextPerson(): void {
  store.reset()
  clearFilter()
  fromTheTop = true
  showList()
}

watch(
  code,
  (next) => {
    step.value = { kind: 'list' }
    void store.load(next)
  },
  { immediate: true },
)

// Paused, closed or taken away while the guest was on it: the message takes the
// place of whatever had focus.
watch(
  () => (store.listState === 'missing' ? 'missing' : list.value?.status),
  (now, before) => {
    if (before === 'live' && now && now !== 'live') stateMessage.value?.focus()
  },
  { flush: 'post' },
)

onBeforeUnmount(() => store.clear())
</script>

<template>
  <div>
    <div
      v-if="store.listState === 'idle' || store.listState === 'loading'"
      class="space-y-4"
      role="status"
      data-testid="shared-list-loading"
    >
      <span class="sr-only">{{ t('utils.loading') }}</span>
      <Skeleton class="h-36 w-full rounded-2xl" />
      <Skeleton class="h-20 w-full rounded-xl" />
      <Skeleton class="h-20 w-full rounded-xl" />
    </div>

    <GuestStateMessage
      v-else-if="store.listState === 'missing'"
      ref="stateMessage"
      :icon="LinkIcon"
      heading-tag="h1"
      :title="t('guestSignup.states.notFound.title')"
      :text="t('guestSignup.states.notFound.text')"
      data-testid="shared-list-not-found"
    />

    <GuestStateMessage
      v-else-if="store.listState === 'failed' || !list"
      :icon="CircleAlertIcon"
      heading-tag="h1"
      :title="t('guestSignup.page.error.title')"
      data-testid="shared-list-error"
    >
      <Button variant="outline" class="h-11" @click="store.load(code)">
        {{ t('guestSignup.page.error.retry') }}
      </Button>
    </GuestStateMessage>

    <article v-else ref="page" class="space-y-5" data-testid="shared-list-page">
      <PublicListHeader
        ref="header"
        :list="list"
        :compact="list.status === 'live' && step.kind !== 'list'"
      />
      <GuestDemoNotice v-if="list.event.is_sandbox" />
      <EventZoneHint :zone="list.event.timezone" />

      <GuestStateMessage
        v-if="list.status === 'paused'"
        ref="stateMessage"
        :icon="CirclePauseIcon"
        :title="t('guestSignup.states.paused.title')"
        :text="t('guestSignup.states.paused.text')"
        data-testid="shared-list-paused"
      />

      <GuestStateMessage
        v-else-if="list.status === 'closed'"
        ref="stateMessage"
        :icon="LockIcon"
        :title="t('guestSignup.states.closed.title')"
        :text="t('guestSignup.states.closed.text')"
        data-testid="shared-list-closed"
      />

      <GuestSignupForm
        v-else-if="step.kind === 'form'"
        :list="list"
        :shift="step.shift"
        :date="step.date"
        @back="showList"
        @done="signedUp"
      />

      <GuestSignupDone
        v-else-if="step.kind === 'done'"
        v-model:link-saved="store.linkSaved"
        :result="step.result"
        :list="list"
        :mailed-to="store.mailedTo"
        :mail-missing="store.mailMissing"
        :link-to-keep="store.linkToKeep"
        :undoing="undoing"
        @another="showList"
        @undo="undo"
        @next="nextPerson"
      />

      <template v-else>
        <!-- The way back to the sign-up, and to the link that may be the only one. -->
        <div
          v-if="store.last"
          class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-primary/10 px-4 py-3"
          data-testid="guest-visit"
        >
          <p class="flex min-w-0 flex-1 basis-56 items-start gap-2 text-sm font-medium">
            <CheckIcon class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <span>
              {{
                t(
                  'guestSignup.list.signedUp',
                  { count: store.signups.length },
                  store.signups.length,
                )
              }}
              <template v-if="noMore">{{ t('guestSignup.done.noMore') }}</template>
            </span>
          </p>
          <Button
            variant="outline"
            class="h-10 max-sm:w-full"
            data-testid="btn-guest-visit"
            @click="showSignup"
          >
            {{
              store.linkToKeep
                ? t('guestSignup.list.signedUpLink')
                : t('guestSignup.list.signedUpShow')
            }}
          </Button>
        </div>

        <div class="space-y-1">
          <p class="font-semibold">{{ t('guestSignup.list.lead') }}</p>
          <p
            v-if="list.max_per_person"
            class="text-sm text-muted-foreground"
            data-testid="shared-list-max"
          >
            {{
              t(
                'guestSignup.list.maxPerPerson',
                { count: list.max_per_person },
                list.max_per_person,
              )
            }}
          </p>
          <p
            v-if="earnsVouchers"
            class="text-sm text-muted-foreground"
            data-testid="shared-list-vouchers-hint"
          >
            {{ t('guestSignup.list.vouchersHint') }}
          </p>
        </div>

        <p
          v-if="signedInName"
          class="flex items-start gap-1.5 text-sm text-muted-foreground"
          data-testid="guest-signed-in"
        >
          <InfoIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {{ t('guestSignup.page.signedIn', { name: signedInName }) }}
        </p>

        <template v-if="list.days.length > 0">
          <PublicShiftFilters v-model="filter" :tasks="tasks" :dates="dates" :any-full="anyFull" />
          <PublicShiftList
            v-if="shownDays.length > 0"
            :days="shownDays"
            :show-names="list.show_names === 'first'"
            :taken="store.taken"
            :readonly="noMore"
            @pick="pick"
          />
          <div
            v-else
            class="grid justify-items-center gap-3 rounded-xl border border-dashed px-4 py-8 text-center text-sm"
            data-testid="shared-list-filtered-empty"
          >
            <p class="text-muted-foreground">{{ t('guestSignup.list.filters.none') }}</p>
            <Button variant="outline" class="h-10" @click="clearFilter">
              {{ t('guestSignup.list.filters.reset') }}
            </Button>
          </div>
        </template>
        <p v-else class="text-sm text-muted-foreground" data-testid="shared-list-empty">
          {{ t('guestSignup.states.empty') }}
        </p>
      </template>
    </article>
  </div>
</template>
