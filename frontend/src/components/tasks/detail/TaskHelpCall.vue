<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { LifeBuoy, Minus, Plus } from '@lucide/vue'
import { useIntervalFn } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useDialog } from '@/composables/useDialog'

import Button from '@/components/ui/button/Button.vue'
import { Label } from '@/components/ui/label'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import type {
  HelpRequestCreated,
  HelpRequestRead,
  TaskHelpRequests,
  TaskRead,
} from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { HELP_DURATIONS, durationParts } from '@/lib/staffing'

/**
 * "Ask for help" on a task page: when a stand is overwhelmed, the people
 * there ask for N people for the next while. The call adds a short shift and
 * goes to the members who are free then by their availability and not on
 * another shift; whoever says yes is booked onto it.
 *
 * Who may send one is the event's setting (`help_requests`); the server says
 * so in `can_send`. The button only shows while the task runs (today is one
 * of its days), since a call always starts now. A running call shows here
 * with who is on their way, and can be ended early.
 */
const props = defineProps<{
  task: TaskRead
}>()

const emit = defineEmits<{
  /** A call added or removed a shift. */
  changed: []
}>()

const { t, locale } = useI18n()
const { get, post } = useAuthenticatedClient()
const { confirmDestructive } = useDialog()

const state = ref<TaskHelpRequests | null>(null)
const open = ref(false)
const sending = ref(false)

const needed = ref(2)
const minutes = ref<number>(60)
const message = ref('')
const includeUnregistered = ref(false)

async function load() {
  const taskId = props.task.id
  try {
    const res = await get<{ data: TaskHelpRequests }>({ url: `/tasks/${taskId}/help-requests` })
    if (props.task.id === taskId) state.value = res.data
  } catch {
    state.value = null
  }
}

watch(() => props.task.id, load, { immediate: true })

/** Today, as a date string, is one of the task's days. */
const runsToday = computed(() => {
  const today = new Date().toLocaleDateString('sv-SE', {
    timeZone: props.task.event_timezone ?? undefined,
  })
  return props.task.start_date <= today && today <= props.task.end_date
})

const running = computed(
  () => state.value?.items.filter((c) => c.state === 'open' || c.state === 'filled') ?? [],
)
// A running call fills up while the page is open.
useIntervalFn(() => {
  if (running.value.length > 0) void load()
}, 30_000)

const canSend = computed(() => !!state.value?.can_send && runsToday.value)
const visible = computed(() => canSend.value || running.value.length > 0)

function durationLabel(m: number): string {
  const { value, unit } = durationParts(m)
  return t(`staffing.help.duration.${unit}`, { n: value.toLocaleString(locale.value) })
}

function openDialog() {
  needed.value = 2
  minutes.value = 60
  message.value = ''
  includeUnregistered.value = false
  open.value = true
}

async function send() {
  sending.value = true
  try {
    const res = await post<{ data: HelpRequestCreated }>({
      url: `/tasks/${props.task.id}/help-requests`,
      body: {
        needed: needed.value,
        minutes: minutes.value,
        message: message.value.trim() || null,
        include_unregistered: includeUnregistered.value,
      },
    })
    const n = res.data.recipient_count
    if (n > 0) toast.success(t('staffing.help.sent', { n }, n))
    else toast.warning(t('staffing.help.sentNobody'))
    open.value = false
    await load()
    emit('changed')
  } catch (error) {
    toastApiError(error)
  } finally {
    sending.value = false
  }
}

async function end(call: HelpRequestRead) {
  const ok = await confirmDestructive(t('staffing.help.endConfirm'))
  if (!ok) return
  try {
    await post({ url: `/help-requests/${call.id}/cancel` })
    toast.success(t('staffing.help.ended'))
    await load()
    emit('changed')
  } catch (error) {
    toastApiError(error)
  }
}

const until = (c: HelpRequestRead) => (c.end_time ?? '').slice(0, 5)
</script>

<template>
  <section
    v-if="visible"
    class="flex flex-col gap-3 rounded-2xl border bg-card p-4"
    :class="running.length > 0 ? 'border-destructive/40' : ''"
    data-testid="task-help-call"
  >
    <div
      v-for="c in running"
      :key="c.id"
      class="flex flex-col gap-2"
      data-testid="task-help-running"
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
            {{
              c.state === 'filled'
                ? t('staffing.help.running.filled')
                : t('staffing.help.running.title')
            }}
          </p>
          <p class="text-sm text-muted-foreground tabular-nums">
            {{
              t('staffing.help.running.status', {
                confirmed: c.confirmed_count,
                needed: c.needed,
                asked: c.recipient_count,
                until: until(c),
              })
            }}
          </p>
          <p v-if="(c.helper_names ?? []).length > 0" class="text-sm">
            {{ t('staffing.help.running.helpers', { names: (c.helper_names ?? []).join(', ') }) }}
          </p>
          <p v-if="c.recipient_count === 0" class="text-sm text-muted-foreground">
            {{ t('staffing.help.running.nobodyAsked') }}
          </p>
        </div>
        <Button
          v-if="c.can_cancel"
          variant="outline"
          size="sm"
          class="shrink-0"
          data-testid="btn-help-end"
          @click="end(c)"
        >
          {{ t('staffing.help.end') }}
        </Button>
      </div>
    </div>

    <div v-if="canSend && running.length === 0" class="flex flex-wrap items-center gap-3">
      <span
        class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"
        aria-hidden="true"
      >
        <LifeBuoy class="size-5" />
      </span>
      <div class="min-w-0 flex-1">
        <p class="font-semibold">{{ t('staffing.help.prompt') }}</p>
        <p class="text-sm text-muted-foreground">{{ t('staffing.help.promptHint') }}</p>
      </div>
      <Button
        variant="destructive"
        class="max-sm:w-full"
        data-testid="btn-help-open"
        @click="openDialog"
      >
        {{ t('staffing.help.button') }}
      </Button>
    </div>

    <ResponsiveDialog v-model:open="open">
      <ResponsiveDialogContent data-testid="dialog-help-call" dialog-class="sm:max-w-[480px]">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{{ t('staffing.help.dialogTitle') }}</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>
            {{ t('staffing.help.dialogDescription') }}
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody class="flex flex-col gap-5">
          <div class="flex flex-col gap-2">
            <Label id="help-needed-label">{{ t('staffing.help.needed') }}</Label>
            <div class="flex items-center gap-3" role="group" aria-labelledby="help-needed-label">
              <Button
                variant="outline"
                size="icon"
                :disabled="needed <= 1"
                :aria-label="t('staffing.help.fewer')"
                @click="needed -= 1"
              >
                <Minus class="size-4" />
              </Button>
              <span
                class="w-8 text-center text-xl font-bold tabular-nums"
                data-testid="help-needed"
              >
                {{ needed }}
              </span>
              <Button
                variant="outline"
                size="icon"
                :disabled="needed >= 10"
                :aria-label="t('staffing.help.more')"
                @click="needed += 1"
              >
                <Plus class="size-4" />
              </Button>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <Label id="help-duration-label">{{ t('staffing.help.durationLabel') }}</Label>
            <div
              class="flex flex-wrap gap-1.5"
              role="radiogroup"
              aria-labelledby="help-duration-label"
            >
              <Button
                v-for="m in HELP_DURATIONS"
                :key="m"
                size="sm"
                role="radio"
                :aria-checked="minutes === m"
                :variant="minutes === m ? 'default' : 'outline'"
                @click="minutes = m"
              >
                {{ durationLabel(m) }}
              </Button>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <Label for="help-message">{{ t('staffing.help.message') }}</Label>
            <Textarea
              id="help-message"
              v-model="message"
              :maxlength="300"
              rows="2"
              :placeholder="t('staffing.help.messagePlaceholder')"
            />
          </div>

          <div class="flex items-start gap-3">
            <Switch
              id="help-unregistered"
              :model-value="includeUnregistered"
              @update:model-value="(v: boolean) => (includeUnregistered = v)"
            />
            <Label for="help-unregistered" class="leading-snug font-normal">
              {{ t('staffing.help.includeUnregistered') }}
            </Label>
          </div>
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button variant="outline" @click="open = false">{{ t('common.actions.cancel') }}</Button>
          <Button
            variant="destructive"
            :disabled="sending"
            data-testid="btn-help-send"
            @click="send"
          >
            {{ t('staffing.help.send') }}
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  </section>
</template>
