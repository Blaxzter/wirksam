<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'

import { Check, Loader2, Search } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useCriticalConfirm } from '@/composables/useCriticalConfirm'

import Button from '@/components/ui/button/Button.vue'
import { Checkbox } from '@/components/ui/checkbox'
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

import CriticalConfirmFields from '@/components/admin/platform/CriticalConfirmFields.vue'
import CriticalConfirmHeader from '@/components/admin/platform/CriticalConfirmHeader.vue'

import type { AdminAssignOwner, AdminEventRow, OwnerCandidate } from '@/client/types.gen'
import { quoted } from '@/lib/admin-platform'
import { normalizeApiError, toastApiError } from '@/lib/api-errors'

/**
 * Hand an event to a new owner, in one dialog with two steps so dialogs never
 * stack: first find the person (by part of the name or address, at least
 * three characters) and pick them, then give the reason and, unless it was
 * confirmed in the last 10 minutes, the password.
 *
 * A refusal that is about the person (already the owner, not approved, gone,
 * suspended) is toasted and goes back to the first step; a refusal of the
 * password or the reason stays on the second. Emits `done` with the event's
 * new row.
 */
const props = defineProps<{
  open: boolean
  event: AdminEventRow | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  done: [row: AdminEventRow]
}>()

const MIN_QUERY = 3
const DEBOUNCE_MS = 300
/** Refusals about the chosen person: choose someone else. */
const PICK_AGAIN = new Set([
  'event.already_owner',
  'admin.owner_target_unapproved',
  'user.transfer_target_inactive',
  'user.transfer_target_not_found',
])

const { t } = useI18n()
const { get, post } = useAuthenticatedClient()
const confirm = useCriticalConfirm()
const uid = useId()
const ids = { search: `${uid}-search`, hint: `${uid}-hint`, notify: `${uid}-notify` }

const step = ref<'pick' | 'confirm'>('pick')
const query = ref('')
const searched = ref('')
const candidates = ref<OwnerCandidate[]>([])
const searching = ref(false)
const picked = ref<OwnerCandidate | null>(null)
const notify = ref(true)
/** The confirmation step was shown since the dialog opened: going back keeps its reason. */
let confirmStarted = false
const fields = ref<InstanceType<typeof CriticalConfirmFields> | null>(null)

const eventName = computed(() => quoted(props.event?.name ?? '', t))
const trimmed = computed(() => query.value.trim())
const tooShort = computed(() => trimmed.value.length < MIN_QUERY)

let timer: ReturnType<typeof setTimeout> | null = null
let latest = 0

function stopTimer() {
  if (timer) clearTimeout(timer)
  timer = null
}

async function search(q: string) {
  if (!props.event) return
  const request = ++latest
  searching.value = true
  try {
    const response = await get<{ data: OwnerCandidate[] }>({
      url: `/admin/events/${props.event.id}/owner-candidates`,
      query: { q },
    })
    if (request !== latest) return
    candidates.value = response.data
    searched.value = q
    if (picked.value && !response.data.some((c) => c.user_id === picked.value?.user_id)) {
      picked.value = null
    }
  } catch (error) {
    if (request !== latest) return
    toastApiError(error)
  } finally {
    if (request === latest) searching.value = false
  }
}

watch(trimmed, (q) => {
  stopTimer()
  if (q.length < MIN_QUERY) {
    // Forget an answer still on its way: it belongs to a longer text.
    latest += 1
    searching.value = false
    candidates.value = []
    searched.value = ''
    return
  }
  timer = setTimeout(() => void search(q), DEBOUNCE_MS)
})

watch(
  () => props.open,
  (open) => {
    if (!open) {
      stopTimer()
      return
    }
    step.value = 'pick'
    query.value = ''
    searched.value = ''
    candidates.value = []
    picked.value = null
    notify.value = true
    confirmStarted = false
    latest += 1
    searching.value = false
  },
  { immediate: true },
)

// Each step has its own buttons, so the one just pressed is gone: focus moves
// to where the new step starts (the reason, or the search), not to the dialog.
watch(step, async (now) => {
  if (!props.open) return
  await nextTick()
  if (now === 'confirm') fields.value?.focusReason()
  else document.getElementById(ids.search)?.focus()
})

function roleText(candidate: OwnerCandidate): string {
  return t(`adminPlatform.events.assign.roles.${candidate.event_role ?? 'none'}`)
}

function toConfirm() {
  if (!picked.value) return
  step.value = 'confirm'
  // The first time a fresh form; after Back only the grace is asked again.
  void (confirmStarted ? confirm.recheck() : confirm.open())
  confirmStarted = true
}

function close(value: boolean) {
  if (!value && confirm.submitting) return
  emit('update:open', value)
}

async function onConfirm() {
  const event = props.event
  const person = picked.value
  if (!event || !person || !confirm.canSubmit) return
  try {
    const response = await confirm.submit((body) => {
      const payload: AdminAssignOwner = { user_id: person.user_id, notify: notify.value, ...body }
      return post<{ data: AdminEventRow }>({
        url: `/admin/events/${event.id}/owner`,
        body: payload,
      })
    })
    if (!response) return
    toast.success(
      t('adminPlatform.events.toasts.ownerAssigned', {
        event: quoted(event.name, t),
        owner: person.label,
      }),
    )
    emit('done', response.data)
    emit('update:open', false)
  } catch (error) {
    toastApiError(error)
    const code = normalizeApiError(error).code
    if (code && PICK_AGAIN.has(code)) {
      picked.value = null
      step.value = 'pick'
    }
  }
}
</script>

<template>
  <ResponsiveDialog :open="props.open" @update:open="close">
    <ResponsiveDialogContent data-testid="assign-owner-dialog">
      <ResponsiveDialogHeader v-if="step === 'pick'">
        <ResponsiveDialogTitle>{{ t('adminPlatform.events.assign.title') }}</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          <i18n-t keypath="adminPlatform.events.assign.description" scope="global">
            <template #event>
              <strong class="font-semibold text-foreground">{{ eventName }}</strong>
            </template>
          </i18n-t>
        </ResponsiveDialogDescription>
      </ResponsiveDialogHeader>
      <CriticalConfirmHeader v-else :title="t('adminPlatform.reauth.title')">
        <template #description>
          <i18n-t keypath="adminPlatform.events.assign.confirmDescription" scope="global">
            <template #event>
              <strong class="font-semibold text-foreground">{{ eventName }}</strong>
            </template>
            <template #owner>
              <strong class="font-semibold whitespace-nowrap text-foreground">{{
                picked?.label
              }}</strong>
            </template>
          </i18n-t>
        </template>
      </CriticalConfirmHeader>

      <ResponsiveDialogBody v-if="step === 'pick'" class="space-y-4 pb-2">
        <div class="space-y-1.5">
          <Label :for="ids.search" class="font-semibold">
            {{ t('adminPlatform.events.assign.search') }}
          </Label>
          <div class="relative">
            <Search
              class="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              :id="ids.search"
              v-model="query"
              type="search"
              autocomplete="off"
              maxlength="100"
              class="h-11 pl-9"
              :aria-describedby="ids.hint"
              data-testid="assign-owner-search"
            />
          </div>
          <p :id="ids.hint" class="text-sm text-muted-foreground">
            {{ t('adminPlatform.events.assign.searchHint') }}
          </p>
        </div>

        <div aria-live="polite">
          <p
            v-if="searching"
            class="flex items-center gap-2 text-sm text-muted-foreground"
            data-testid="assign-owner-searching"
          >
            <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            {{ t('adminPlatform.events.assign.searching') }}
          </p>
          <p
            v-else-if="!tooShort && searched && candidates.length === 0"
            class="text-sm text-muted-foreground"
            data-testid="assign-owner-no-results"
          >
            {{ t('adminPlatform.events.assign.noResults', { query: quoted(searched, t) }) }}
          </p>
        </div>

        <ul
          v-if="!tooShort && candidates.length > 0"
          class="max-h-64 divide-y overflow-y-auto rounded-md border"
          :aria-label="t('adminPlatform.events.assign.results')"
          data-testid="assign-owner-results"
        >
          <li v-for="candidate in candidates" :key="candidate.user_id">
            <button
              type="button"
              class="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              :class="picked?.user_id === candidate.user_id ? 'bg-muted' : undefined"
              :aria-pressed="picked?.user_id === candidate.user_id"
              data-testid="assign-owner-candidate"
              @click="picked = candidate"
            >
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-semibold">{{ candidate.label }}</span>
                <span class="block truncate text-xs text-muted-foreground">
                  {{ candidate.email }}
                </span>
                <span class="block text-xs text-muted-foreground">{{ roleText(candidate) }}</span>
              </span>
              <Check
                v-if="picked?.user_id === candidate.user_id"
                class="size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
            </button>
          </li>
        </ul>

        <div class="flex items-center gap-3">
          <Checkbox
            :id="ids.notify"
            :model-value="notify"
            class="size-5"
            data-testid="assign-owner-notify"
            @update:model-value="(value) => (notify = value === true)"
          />
          <Label :for="ids.notify" class="font-normal">
            {{ t('adminPlatform.events.assign.notify') }}
          </Label>
        </div>
      </ResponsiveDialogBody>

      <ResponsiveDialogBody v-else class="space-y-4 pb-2">
        <CriticalConfirmFields ref="fields" :confirm="confirm" @submit="onConfirm" />
      </ResponsiveDialogBody>

      <ResponsiveDialogFooter v-if="step === 'pick'">
        <Button variant="outline" @click="close(false)">
          {{ t('common.actions.cancel') }}
        </Button>
        <Button :disabled="!picked" data-testid="assign-owner-next" @click="toConfirm">
          {{ t('adminPlatform.events.assign.next') }}
        </Button>
      </ResponsiveDialogFooter>
      <ResponsiveDialogFooter v-else>
        <Button
          variant="outline"
          :disabled="confirm.submitting"
          data-testid="assign-owner-back"
          @click="step = 'pick'"
        >
          {{ t('adminPlatform.events.assign.back') }}
        </Button>
        <Button
          variant="destructive"
          :disabled="!confirm.canSubmit"
          :aria-busy="confirm.submitting ? 'true' : undefined"
          data-testid="critical-confirm-submit"
          @click="onConfirm"
        >
          <Loader2 v-if="confirm.submitting" class="size-4 animate-spin" aria-hidden="true" />
          {{ t('adminPlatform.events.assign.confirm') }}
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>
