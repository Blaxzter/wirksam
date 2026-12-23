<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { type DateValue, parseDate } from '@internationalized/date'
import { Clock } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import Button from '@/components/ui/button/Button.vue'
import { DatePicker } from '@/components/ui/date-picker'
import Input from '@/components/ui/input/Input.vue'
import Label from '@/components/ui/label/Label.vue'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

import type { EventMemberRead, WorkLogRead } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'

const open = defineModel<boolean>('open', { required: true })

const props = defineProps<{
  eventId: string
  /** Who can be picked. Ignored when `userId` or `entry` fixes the volunteer. */
  members: EventMemberRead[]
  /** Preselect and lock the volunteer. */
  userId?: string | null
  /** Edit this entry instead of creating one. */
  entry?: WorkLogRead | null
}>()

const emit = defineEmits<{ saved: [] }>()

const { t, locale } = useI18n()
const { post, patch } = useAuthenticatedClient()

const MAX_HOURS = 24

const memberId = ref('')
const date = ref('')
const hours = ref('')
const note = ref('')
const saving = ref(false)
/** Save was pressed with something missing: from then on it is said at the field. */
const attempted = ref(false)
const fields = ref<HTMLElement | null>(null)

/** "1.5", or "1,5" where that is how it is written. */
const decimal = (value: number) =>
  new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2, useGrouping: false }).format(
    value,
  )

// The picker works in DateValues; the payload keeps the ISO string.
const dateValue = computed({
  get: (): DateValue | undefined => (date.value ? parseDate(date.value) : undefined),
  set: (value: DateValue | undefined) => {
    date.value = value ? value.toString() : ''
  },
})

const isEdit = computed(() => !!props.entry)
const lockedUser = computed(() => props.entry?.user_id ?? props.userId ?? null)

function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

watch(open, (isOpen) => {
  if (!isOpen) return
  memberId.value = lockedUser.value ?? ''
  date.value = props.entry?.date ?? todayIso()
  hours.value = props.entry ? decimal(props.entry.minutes / 60) : ''
  note.value = props.entry?.description ?? ''
  attempted.value = false
})

/** Accept "1,5" as well as "1.5" — German keyboards type the comma. */
const minutes = computed(() => {
  const value = Number(hours.value.replace(',', '.'))
  return Number.isFinite(value) ? Math.round(value * 60) : NaN
})

const problems = computed(() => ({
  member: memberId.value ? null : t('duties.hours.form.memberRequired'),
  date: date.value ? null : t('duties.events.fields.dateRequired'),
  hours:
    minutes.value > 0 && minutes.value <= MAX_HOURS * 60
      ? null
      : t('duties.hours.form.hoursInvalid', { max: MAX_HOURS }),
  note: note.value.trim() ? null : t('duties.hours.form.noteRequired'),
}))
/** What each field says, once saving was tried. */
const errors = computed(() =>
  attempted.value ? problems.value : { member: null, date: null, hours: null, note: null },
)

async function save() {
  if (saving.value) return
  attempted.value = true
  if (Object.values(problems.value).some(Boolean)) {
    await nextTick()
    fields.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    return
  }
  saving.value = true
  try {
    const body = { date: date.value, minutes: minutes.value, description: note.value.trim() }
    if (props.entry) {
      await patch({ url: `/events/${props.eventId}/work-logs/${props.entry.id}`, body })
      toast.success(t('duties.hours.form.updated'))
    } else {
      await post({
        url: `/events/${props.eventId}/work-logs`,
        body: { ...body, user_id: memberId.value },
      })
      toast.success(t('duties.hours.form.created'))
    }
    open.value = false
    emit('saved')
  } catch (error) {
    toastApiError(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <ResponsiveDialog v-model:open="open">
    <ResponsiveDialogContent dialog-class="sm:max-w-md">
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle class="flex items-center gap-2">
          <Clock class="h-5 w-5" />
          {{ isEdit ? t('duties.hours.form.editTitle') : t('duties.hours.form.createTitle') }}
        </ResponsiveDialogTitle>
        <ResponsiveDialogDescription class="text-left">
          {{ t('duties.hours.form.description') }}
        </ResponsiveDialogDescription>
      </ResponsiveDialogHeader>

      <ResponsiveDialogBody class="pb-2">
        <div ref="fields" class="space-y-4">
          <div v-if="!lockedUser" class="space-y-2">
            <Label for="work-log-member">{{ t('duties.hours.form.member') }}</Label>
            <Select v-model="memberId">
              <SelectTrigger
                id="work-log-member"
                class="w-full"
                :aria-invalid="!!errors.member || undefined"
                :aria-describedby="errors.member ? 'work-log-member-error' : undefined"
                data-testid="work-log-member"
              >
                <SelectValue :placeholder="t('duties.hours.form.memberPlaceholder')" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="m in members" :key="m.user_id" :value="m.user_id">
                  {{ m.name ?? m.email }}
                </SelectItem>
              </SelectContent>
            </Select>
            <p v-if="errors.member" id="work-log-member-error" class="text-sm text-destructive">
              {{ errors.member }}
            </p>
          </div>

          <div class="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
            <div class="space-y-2" data-testid="work-log-date">
              <Label for="work-log-date">{{ t('duties.hours.form.date') }}</Label>
              <DatePicker
                id="work-log-date"
                v-model="dateValue"
                :aria-invalid="!!errors.date || undefined"
                :aria-describedby="errors.date ? 'work-log-date-error' : undefined"
              />
              <p v-if="errors.date" id="work-log-date-error" class="text-sm text-destructive">
                {{ errors.date }}
              </p>
            </div>
            <div class="space-y-2">
              <Label for="work-log-hours">{{ t('duties.hours.form.hours') }}</Label>
              <Input
                id="work-log-hours"
                v-model="hours"
                inputmode="decimal"
                :placeholder="decimal(1.5)"
                :aria-invalid="!!errors.hours || undefined"
                :aria-describedby="
                  errors.hours ? 'work-log-hours-error work-log-hours-hint' : 'work-log-hours-hint'
                "
                data-testid="work-log-hours"
              />
              <p v-if="errors.hours" id="work-log-hours-error" class="text-sm text-destructive">
                {{ errors.hours }}
              </p>
            </div>
          </div>
          <p id="work-log-hours-hint" class="-mt-2 text-xs text-muted-foreground">
            {{ t('duties.hours.form.hoursHint') }}
          </p>

          <div class="space-y-2">
            <Label for="work-log-note">{{ t('duties.hours.form.note') }}</Label>
            <Textarea
              id="work-log-note"
              v-model="note"
              :placeholder="t('duties.hours.form.notePlaceholder')"
              maxlength="500"
              rows="2"
              :aria-invalid="!!errors.note || undefined"
              :aria-describedby="errors.note ? 'work-log-note-error' : undefined"
              data-testid="work-log-note"
            />
            <p v-if="errors.note" id="work-log-note-error" class="text-sm text-destructive">
              {{ errors.note }}
            </p>
          </div>
        </div>
      </ResponsiveDialogBody>

      <ResponsiveDialogFooter>
        <Button variant="outline" @click="open = false">
          {{ t('common.actions.cancel') }}
        </Button>
        <Button
          class="aria-disabled:opacity-50"
          :aria-disabled="saving || undefined"
          data-testid="btn-save-work-log"
          @click="save"
        >
          {{ saving ? t('common.states.saving') : t('common.actions.save') }}
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>
