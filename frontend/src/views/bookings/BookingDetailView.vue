<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue'

import {
  ArrowLeft,
  Bell,
  Calendar,
  Clock,
  ExternalLink,
  History,
  Map as MapIcon,
  MapPin,
  NotebookPen,
  Pencil,
  Plus,
  Tag,
  Trash2,
} from '@lucide/vue'
import { useMediaQuery, useNow } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import { useAuthStore } from '@/stores/auth'
import type { BookingReminder } from '@/stores/bookingReminder'
import { ALLOWED_OFFSETS, useBookingReminderStore } from '@/stores/bookingReminder'
import { useNotificationStore } from '@/stores/notification'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useDialog } from '@/composables/useDialog'
import { useFormatters } from '@/composables/useFormatters'

import Button from '@/components/ui/button/Button.vue'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { RESPONSIVE_DIALOG_MOBILE_QUERY } from '@/components/ui/responsive-dialog'
import { Textarea } from '@/components/ui/textarea'

import EventZoneHint from '@/components/events/EventZoneHint.vue'
import LocationDescription from '@/components/locations/LocationDescription.vue'
import ReminderEntryRow from '@/components/notifications/ReminderEntryRow.vue'
import ShiftRoster from '@/components/tasks/ShiftRoster.vue'
import TaskInChargeCard from '@/components/tasks/detail/TaskInChargeCard.vue'
import VenueMiniMap from '@/components/venue-map/VenueMiniMap.vue'

import type {
  BookingRead,
  LocationDetailRead,
  ShiftBookingEntry,
  ShiftRead,
  TaskRead,
} from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { shiftHasEnded, shiftStartsAt } from '@/lib/shift-time'

/**
 * One booking, opened on the day itself as often as before it: when and where
 * the shift is, whom to ask, the way there and who else is on it, then the
 * volunteer's own note and reminders (beside all that on a wide screen).
 * Handing the shift back sits at the end.
 */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { get, patch, delete: del } = useAuthenticatedClient()
const { confirmDestructive } = useDialog()
const { formatTimeRange, formatDateLabel } = useFormatters()
const authStore = useAuthStore()
const reminderStore = useBookingReminderStore()
const notificationStore = useNotificationStore()

const reminderChannels = computed(() => {
  const channels = ['email', 'push']
  if (notificationStore.telegramBinding?.is_verified) channels.push('telegram')
  return channels
})

const bookingId = computed(() => route.params.bookingId as string)

const loading = ref(true)
const booking = ref<BookingRead | null>(null)
const shift = ref<ShiftRead | null>(null)
/** Who else is booked; null when the roster could not be loaded, which hides its card. */
const slotBookings = ref<ShiftBookingEntry[] | null>(null)
/** The task behind the shift: its name, who is in charge, its event's zone. */
const task = ref<TaskRead | null>(null)
/** The place: how to get there, whom to ask, where on the map. */
const place = ref<LocationDetailRead | null>(null)

const isPhone = useMediaQuery(RESPONSIVE_DIALOG_MOBILE_QUERY)
const myId = computed(() => authStore.profile?.id ?? authStore.user?.id ?? null)

/**
 * The task's name, which is what someone recognises. The shift's own title is
 * made of that name and its times ("Café counter 13:00-14:30"), which stand
 * right below, so it is only the fallback.
 */
const headline = computed(() => task.value?.name || shift.value?.title)

const placePin = computed(() => place.value?.pins?.[0] ?? null)
const placeHasDetails = computed(() => {
  const p = place.value
  return !!(p && (p.description?.trim() || p.address || p.map_url || p.contact))
})

// Notes
const editingNotes = ref(false)
const notesValue = ref('')
const savingNotes = ref(false)
const notesField = useTemplateRef<InstanceType<typeof Textarea>>('notesField')
const editNotesButton = useTemplateRef<InstanceType<typeof Button>>('editNotesButton')

/** Edit and Save each vanish with the click, so focus is handed on by hand. */
async function editNotes() {
  editingNotes.value = true
  await nextTick()
  ;(notesField.value?.$el as HTMLElement | undefined)?.focus()
}

async function closeNotes() {
  editingNotes.value = false
  notesValue.value = booking.value?.notes ?? ''
  await nextTick()
  ;(editNotesButton.value?.$el as HTMLElement | undefined)?.focus()
}

// Reminders
const bookingReminders = ref<BookingReminder[]>([])
const loadingReminderIds = ref(new Set<string>())

const activeReminders = computed(() => bookingReminders.value.filter((r) => r.status === 'pending'))

const pastReminders = computed(() => bookingReminders.value.filter((r) => r.status !== 'pending'))

const hasAnyReminders = computed(() => bookingReminders.value.length > 0)

const now = useNow({ interval: 60_000 })

/**
 * What can still be added: nothing on a cancelled booking (the server refuses
 * it), no moment that has passed (it would expire at once), and none twice.
 */
const availableReminderOffsets = computed(() => {
  const s = shift.value
  if (!s || !isConfirmed.value) return []
  const starts = shiftStartsAt(s.date, s.start_time, s.event_timezone).getTime()
  return ALLOWED_OFFSETS.filter(
    (o) =>
      starts - o * 60_000 > now.value.getTime() &&
      !bookingReminders.value.some((r) => r.offset_minutes === o && r.status === 'pending'),
  )
})

function getReminderOffsetLabel(offset: number): string {
  return t(`notifications.reminders.offset.${offset}`)
}

const timeDisplay = computed(() =>
  shift.value ? formatTimeRange(shift.value.start_time, shift.value.end_time) : '',
)

const isConfirmed = computed(() => booking.value?.status === 'confirmed')

/** Over, so it can no longer be cancelled (the server says `booking.shift_over`). */
const isInPast = computed(() => {
  const s = shift.value
  if (!s) return false
  return shiftHasEnded(s.date, s.start_time, s.end_time, s.event_timezone)
})

// ── Data loading ──────────────────────────────────────────────

async function loadData() {
  loading.value = true
  try {
    // Load booking
    const bookingRes = await get<{ data: BookingRead }>({
      url: `/bookings/${bookingId.value}`,
    })
    booking.value = bookingRes.data
    notesValue.value = bookingRes.data.notes ?? ''

    // Load shift if booking has one
    if (bookingRes.data.shift_id) {
      const [slotRes, reminders] = await Promise.all([
        get<{ data: ShiftRead }>({
          url: `/shifts/${bookingRes.data.shift_id}`,
        }),
        reminderStore.fetchBookingReminders(bookingId.value),
        notificationStore.fetchTelegramBinding(),
      ])
      shift.value = slotRes.data
      bookingReminders.value = reminders

      // Each on its own: a refused or failed one hides its card rather than
      // sending the volunteer back to My Bookings.
      await Promise.all([
        loadSlotBookings(bookingRes.data.shift_id),
        loadTask(slotRes.data.task_id),
        loadPlace(slotRes.data.location_id),
      ])
    }
  } catch {
    toast.error(t('duties.bookings.detail.loadFailed'))
    router.replace({ name: 'my-bookings' })
  } finally {
    loading.value = false
  }
}

async function loadSlotBookings(shiftId: string) {
  try {
    const res = await get<{ data: ShiftBookingEntry[] }>({ url: `/shifts/${shiftId}/bookings` })
    slotBookings.value = res.data
  } catch {
    slotBookings.value = null
  }
}

async function loadTask(taskId: string | null | undefined) {
  if (!taskId) return
  try {
    task.value = (await get<{ data: TaskRead }>({ url: `/tasks/${taskId}` })).data
  } catch {
    task.value = null
  }
}

async function loadPlace(locationId: string | null | undefined) {
  if (!locationId) return
  try {
    place.value = (await get<{ data: LocationDetailRead }>({ url: `/locations/${locationId}` })).data
  } catch {
    place.value = null
  }
}

// ── Actions ───────────────────────────────────────────────────

async function saveNotes() {
  if (!booking.value) return
  savingNotes.value = true
  try {
    await patch({
      url: `/bookings/${booking.value.id}`,
      body: { notes: notesValue.value || null },
    })
    booking.value = { ...booking.value, notes: notesValue.value || null }
    await closeNotes()
    toast.success(t('duties.shifts.detail.notesSaved'))

    // The roster shows the note, too.
    if (booking.value.shift_id) await loadSlotBookings(booking.value.shift_id)
  } catch (error) {
    toastApiError(error)
  } finally {
    savingNotes.value = false
  }
}

async function cancelBooking() {
  if (!booking.value) return
  const confirmed = await confirmDestructive({
    title: t('duties.bookings.cancelTitle', { task: headline.value ?? '' }),
    text: shift.value ? `${formatDateLabel(shift.value.date)}, ${timeDisplay.value}` : '',
    confirmText: t('duties.bookings.cancel'),
    cancelText: t('duties.bookings.cancelKeep'),
  })
  if (!confirmed) return
  try {
    await del({ url: `/bookings/${booking.value.id}` })
    toast.success(t('duties.bookings.cancelSuccess'))
    router.replace({ name: 'my-bookings' })
  } catch (error) {
    toastApiError(error)
  }
}

async function addReminder(offset: number) {
  if (!booking.value) return
  try {
    const reminder = await reminderStore.addBookingReminder(booking.value.id, offset, ['push'])
    bookingReminders.value = [...bookingReminders.value, reminder].sort(
      (a, b) => a.offset_minutes - b.offset_minutes,
    )
  } catch {
    toast.error(t('notifications.reminders.perBooking.addFailed'))
  }
}

async function toggleReminderChannel(reminderId: string, channel: string) {
  const reminder = bookingReminders.value.find((r) => r.id === reminderId)
  if (!reminder) return
  const hasChannel = reminder.channels.includes(channel)
  if (hasChannel && reminder.channels.length === 1) return // Must keep at least one

  // Optimistic update: remove old, re-add with new channels
  const newChannels = hasChannel
    ? reminder.channels.filter((c) => c !== channel)
    : [...reminder.channels, channel]

  loadingReminderIds.value.add(reminderId)
  let newId: string | null = null
  try {
    // Delete and re-create with new channels (no PATCH endpoint for reminders)
    await reminderStore.deleteReminder(reminderId)
    if (!booking.value) return
    const newReminder = await reminderStore.addBookingReminder(
      booking.value.id,
      reminder.offset_minutes,
      newChannels,
    )
    newId = newReminder.id
    bookingReminders.value = bookingReminders.value
      .filter((r) => r.id !== reminderId)
      .concat(newReminder)
      .sort((a, b) => a.offset_minutes - b.offset_minutes)
  } catch {
    toast.error(t('notifications.reminders.perBooking.addFailed'))
    // Reload to recover
    bookingReminders.value = await reminderStore.fetchBookingReminders(booking.value!.id)
  } finally {
    loadingReminderIds.value.delete(reminderId)
    if (newId) loadingReminderIds.value.delete(newId)
  }
}

async function removeReminder(reminderId: string) {
  loadingReminderIds.value.add(reminderId)
  try {
    await reminderStore.deleteReminder(reminderId)
    bookingReminders.value = bookingReminders.value.filter((r) => r.id !== reminderId)
  } catch {
    toast.error(t('notifications.reminders.perBooking.removeFailed'))
  } finally {
    loadingReminderIds.value.delete(reminderId)
  }
}

onMounted(loadData)

// The cards of the task page, which this page is the other half of.
const cardClass =
  'flex min-w-0 flex-col gap-3 rounded-[18px] border bg-card p-4 text-card-foreground sm:gap-3.5 sm:rounded-[20px] sm:px-[22px] sm:py-5'
const cardTitleClass = 'flex items-center gap-2 text-base font-bold'
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col gap-5 md:gap-6">
    <RouterLink
      data-testid="btn-back"
      :to="{ name: 'my-bookings' }"
      class="-mb-2 flex min-h-8 items-center gap-1.5 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 max-xl:hidden"
    >
      <ArrowLeft class="size-4" aria-hidden="true" />
      {{ t('duties.bookings.title') }}
    </RouterLink>

    <div v-if="loading" class="flex items-center justify-center py-12">
      <div class="border-primary h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" />
    </div>

    <template v-else-if="booking && shift">
      <header class="flex flex-col gap-1">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1
            data-testid="page-heading"
            class="min-w-0 text-2xl font-bold tracking-tight break-words sm:text-3xl"
          >
            {{ headline }}
          </h1>
          <span
            data-testid="booking-status"
            class="inline-flex min-h-[22px] shrink-0 items-center rounded-full px-2 text-xs font-bold whitespace-nowrap"
            :class="
              isConfirmed ? 'bg-primary/12 text-primary' : 'bg-destructive/10 text-destructive'
            "
          >
            {{ t(`duties.bookings.statuses.${booking.status ?? 'confirmed'}`) }}
          </span>
        </div>
        <EventZoneHint :zone="task?.event_timezone" />
      </header>

      <!-- Past shift banner -->
      <div
        v-if="isInPast"
        class="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-800 dark:bg-amber-950/20"
      >
        <History class="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <p class="text-sm font-medium text-amber-800 dark:text-amber-200">
          {{ t('duties.shifts.detail.over') }}
        </p>
      </div>

      <div
        class="grid items-start gap-4 md:gap-5"
        :class="{ 'lg:grid-cols-[minmax(0,1fr)_24rem]': isConfirmed || hasAnyReminders }"
      >
        <!-- The shift: when and where, whom to ask, the way there, who else -->
        <div class="flex min-w-0 flex-col gap-4 md:gap-5">
          <section
            aria-labelledby="booking-shift-title"
            :class="cardClass"
            data-testid="section-shift-info"
          >
            <h2 id="booking-shift-title" :class="cardTitleClass">
              {{ t('duties.shifts.detail.title') }}
            </h2>
            <dl class="grid gap-4 sm:grid-cols-2">
              <div class="relative min-w-0 pl-[26px]">
                <dt class="text-xs text-muted-foreground">
                  <Calendar class="absolute top-0.5 left-0 size-4" aria-hidden="true" />
                  {{ t('duties.shifts.detail.date') }}
                </dt>
                <dd class="text-[15px] font-semibold">
                  {{
                    formatDateLabel(shift.date, {
                      weekday: 'long',
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })
                  }}
                </dd>
              </div>
              <div v-if="timeDisplay" class="relative min-w-0 pl-[26px]">
                <dt class="text-xs text-muted-foreground">
                  <Clock class="absolute top-0.5 left-0 size-4" aria-hidden="true" />
                  {{ t('duties.shifts.detail.time') }}
                </dt>
                <dd class="text-[15px] font-semibold tabular-nums">{{ timeDisplay }}</dd>
              </div>
              <div v-if="shift.location" class="relative min-w-0 pl-[26px]">
                <dt class="text-xs text-muted-foreground">
                  <MapPin class="absolute top-0.5 left-0 size-4" aria-hidden="true" />
                  {{ t('duties.shifts.detail.location') }}
                </dt>
                <dd class="text-[15px] font-semibold break-words">{{ shift.location }}</dd>
              </div>
              <div v-if="shift.category" class="relative min-w-0 pl-[26px]">
                <dt class="text-xs text-muted-foreground">
                  <Tag class="absolute top-0.5 left-0 size-4" aria-hidden="true" />
                  {{ t('duties.shifts.detail.category') }}
                </dt>
                <dd class="text-[15px] font-semibold break-words">{{ shift.category }}</dd>
              </div>
            </dl>

            <p v-if="shift.description" class="text-sm whitespace-pre-line">
              {{ shift.description }}
            </p>

            <Button v-if="task" variant="outline" size="sm" class="self-start" as-child>
              <RouterLink :to="{ name: 'task-detail', params: { eventId: task.id } }">
                <ExternalLink class="size-3.5" aria-hidden="true" />
                {{ t('duties.shifts.detail.viewTask') }}
              </RouterLink>
            </Button>
          </section>

          <TaskInChargeCard
            v-if="task?.managers?.length"
            :task="task"
            :my-id="myId"
            :compact="isPhone"
          />

          <section
            v-if="place && (placeHasDetails || placePin)"
            aria-labelledby="booking-place-title"
            :class="cardClass"
            data-testid="section-place"
          >
            <h2 id="booking-place-title" :class="cardTitleClass">
              <MapIcon class="size-[18px] shrink-0 text-primary" aria-hidden="true" />
              {{ placePin ? t('duties.shifts.detail.placeAndPlan') : t('locations.details.title') }}
            </h2>
            <LocationDescription v-if="placeHasDetails" :location="place" />
            <VenueMiniMap
              v-if="placePin"
              :event-id="place.event_id"
              :pin="placePin"
              :location-id="place.id"
            />
          </section>

          <!-- Hidden when the roster could not be loaded -->
          <ShiftRoster
            v-if="slotBookings"
            :bookings="slotBookings"
            :capacity="shift.max_bookings ?? 1"
            :hide-free="isInPast"
            :compact="isPhone"
            :my-id="myId"
          />
        </div>

        <!-- Their own part: the note and the reminders -->
        <div
          v-if="isConfirmed || hasAnyReminders"
          class="flex min-w-0 flex-col gap-4 md:gap-5"
        >
          <section
            v-if="isConfirmed"
            aria-labelledby="booking-notes-title"
            :class="cardClass"
            data-testid="section-notes"
          >
            <div class="flex min-h-8 items-center justify-between gap-3">
              <h2 id="booking-notes-title" :class="cardTitleClass">
                <NotebookPen class="size-[18px] shrink-0 text-primary" aria-hidden="true" />
                {{ t('duties.shifts.detail.myNotes') }}
              </h2>
              <Button
                v-if="!editingNotes"
                ref="editNotesButton"
                variant="ghost"
                size="sm"
                class="-mr-2"
                data-testid="btn-edit-notes"
                @click="editNotes"
              >
                <Pencil class="size-3.5" aria-hidden="true" />
                {{ t('common.actions.edit') }}
              </Button>
            </div>
            <div v-if="editingNotes" class="space-y-3">
              <Textarea
                ref="notesField"
                v-model="notesValue"
                :placeholder="t('duties.shifts.detail.notesPlaceholder')"
                aria-labelledby="booking-notes-title"
                rows="3"
              />
              <div class="flex justify-end gap-2">
                <Button variant="ghost" size="sm" @click="closeNotes">
                  {{ t('common.actions.cancel') }}
                </Button>
                <Button size="sm" :disabled="savingNotes" @click="saveNotes">
                  {{ t('common.actions.save') }}
                </Button>
              </div>
            </div>
            <p v-else-if="booking.notes" class="text-sm break-words whitespace-pre-line">
              {{ booking.notes }}
            </p>
            <p v-else class="text-sm text-muted-foreground">
              {{ t('duties.shifts.detail.noNotes') }}
            </p>
          </section>

          <section
            aria-labelledby="booking-reminders-title"
            :class="cardClass"
            data-testid="section-reminders"
          >
            <div>
              <h2 id="booking-reminders-title" :class="cardTitleClass">
                <Bell class="size-[18px] shrink-0 text-primary" aria-hidden="true" />
                {{ t('notifications.reminders.perBooking.title') }}
              </h2>
              <p v-if="isConfirmed" class="mt-1 text-sm text-muted-foreground">
                {{ t('notifications.reminders.description') }}
              </p>
            </div>

            <ReminderEntryRow
              v-for="reminder in activeReminders"
              :key="reminder.offset_minutes"
              :offset-label="getReminderOffsetLabel(reminder.offset_minutes)"
              :channels="reminder.channels"
              :available-channels="reminderChannels"
              :loading="loadingReminderIds.has(reminder.id)"
              @toggle-channel="(ch) => toggleReminderChannel(reminder.id, ch)"
              @remove="removeReminder(reminder.id)"
            />

            <!-- Past reminders (sent/expired): read-only, muted -->
            <ReminderEntryRow
              v-for="reminder in pastReminders"
              :key="reminder.id"
              :offset-label="getReminderOffsetLabel(reminder.offset_minutes)"
              :channels="reminder.channels"
              :available-channels="reminderChannels"
              readonly
              :status-label="t(`notifications.reminders.perBooking.${reminder.status}`)"
            />

            <p v-if="!hasAnyReminders" class="text-sm text-muted-foreground">
              {{ t('notifications.reminders.perBooking.empty') }}
            </p>

            <DropdownMenu v-if="availableReminderOffsets.length > 0">
              <DropdownMenuTrigger as-child>
                <Button
                  variant="outline"
                  size="sm"
                  class="self-start"
                  data-testid="btn-add-reminder"
                >
                  <Plus class="size-3.5" aria-hidden="true" />
                  {{ t('notifications.reminders.perBooking.add') }}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem
                  v-for="offset in availableReminderOffsets"
                  :key="offset"
                  :data-testid="`reminder-offset-${offset}`"
                  @click="addReminder(offset)"
                >
                  {{ getReminderOffsetLabel(offset) }}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </section>
        </div>
      </div>

      <div v-if="isConfirmed && !isInPast" class="flex justify-end">
        <Button
          data-testid="btn-cancel-booking"
          variant="destructive"
          class="max-sm:h-11 max-sm:w-full"
          @click="cancelBooking"
        >
          <Trash2 class="size-4" aria-hidden="true" />
          {{ t('duties.bookings.cancel') }}
        </Button>
      </div>
    </template>
  </div>
</template>
