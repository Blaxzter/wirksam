<script setup lang="ts">
import { computed, ref } from 'vue'

import { AlertTriangle, ChevronRight, Clock, Download, Plus } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useDialog } from '@/composables/useDialog'

import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import HoursBreakdown from '@/components/events/HoursBreakdown.vue'
import WorkLogFormDialog from '@/components/events/WorkLogFormDialog.vue'
import GuestTag from '@/components/shared-lists/GuestTag.vue'

import type {
  EventMemberRead,
  VolunteerHours,
  VolunteerHoursDetail,
  WorkLogRead,
} from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { formatHours } from '@/lib/format'
import { rememberPlace } from '@/lib/keep-focus'

const props = defineProps<{
  eventId: string
  hours: VolunteerHours[]
  members: EventMemberRead[]
}>()

const emit = defineEmits<{ updated: [] }>()

const { t } = useI18n()
const { get, delete: del } = useAuthenticatedClient()
const { confirmDestructive } = useDialog()

const hoursLabel = (minutes: number) => t('duties.hours.unit', { value: formatHours(minutes) })
/** A guest whose data was erased still counts, without a name. */
const displayName = (h: VolunteerHours) =>
  h.name ?? h.email ?? (h.is_guest ? t('sharedLists.guest.erased') : '?')

/** Members with nothing yet stay listed in the members card; here they are noise. */
const rows = computed(() =>
  props.hours.filter((h) => h.total_minutes > 0 || h.shift_count > 0 || h.upcoming_shift_count > 0),
)

const untimedCount = computed(() => props.hours.reduce((n, h) => n + h.untimed_shift_count, 0))

// --- Export ---

const exporting = ref(false)

async function exportCsv() {
  if (exporting.value) return
  exporting.value = true
  try {
    const response = await get<{ data: string }>({ url: `/events/${props.eventId}/hours/export` })
    const blob = new Blob([response.data], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'worked-hours.csv'
    a.click()
    URL.revokeObjectURL(url)
  } catch (error) {
    toastApiError(error)
  } finally {
    exporting.value = false
  }
}

// --- Detail dialog ---

const detailOpen = ref(false)
const detail = ref<VolunteerHoursDetail | null>(null)
/**
 * The name the open row stands for. A shared list's guest account pools the
 * sign-ups of everyone who confirmed one address, so it has a row per name,
 * and the detail asks for that one person's (`?name=`).
 */
const detailName = ref<string | null>(null)

/** One row per person: a guest account repeats its user id under each name. */
const rowKey = (h: VolunteerHours) => `${h.user_id}:${h.is_guest ? (h.name ?? '') : ''}`

async function loadDetail(userId: string, name: string | null) {
  try {
    const res = await get<{ data: VolunteerHoursDetail }>({
      url: `/events/${props.eventId}/hours/${userId}`,
      ...(name !== null ? { query: { name } } : {}),
    })
    detail.value = res.data
  } catch (error) {
    toastApiError(error)
  }
}

async function openDetail(row: VolunteerHours) {
  detail.value = null
  detailName.value = row.is_guest ? (row.name ?? null) : null
  detailOpen.value = true
  await loadDetail(row.user_id, detailName.value)
}

// --- Entry form ---

const formOpen = ref(false)
const formUserId = ref<string | null>(null)
const formEntry = ref<WorkLogRead | null>(null)

function addEntry(userId: string | null = null) {
  formUserId.value = userId
  formEntry.value = null
  formOpen.value = true
}

function editEntry(entry: WorkLogRead) {
  formUserId.value = entry.user_id
  formEntry.value = entry
  formOpen.value = true
}

async function deleteEntry(entry: WorkLogRead) {
  const keepFocus = rememberPlace(document.activeElement)
  const confirmed = await confirmDestructive({
    title: t('duties.hours.detail.deleteTitle'),
    text: t('duties.hours.detail.deleteConfirm'),
    confirmText: t('duties.hours.detail.delete'),
  })
  if (!confirmed) return
  try {
    await del({ url: `/events/${props.eventId}/work-logs/${entry.id}` })
    toast.success(t('duties.hours.detail.deleted'))
    keepFocus()
    await afterChange()
  } catch (error) {
    toastApiError(error)
  }
}

async function afterChange() {
  emit('updated')
  if (detailOpen.value && detail.value) {
    await loadDetail(detail.value.summary.user_id, detailName.value)
  }
}
</script>

<template>
  <Card data-testid="section-event-hours">
    <CardHeader>
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0 flex-1 space-y-1">
          <CardTitle as="h2" class="flex items-center gap-2">
            <Clock class="h-5 w-5 shrink-0" />
            {{ t('duties.hours.event.title') }}
          </CardTitle>
          <CardDescription>{{ t('duties.hours.event.subtitle') }}</CardDescription>
        </div>
        <div class="flex gap-2 max-sm:w-full max-sm:flex-wrap max-sm:*:flex-1">
          <Button
            variant="outline"
            size="sm"
            class="aria-disabled:opacity-50"
            data-testid="btn-export-hours"
            :aria-disabled="exporting || undefined"
            @click="exportCsv"
          >
            <Download />
            {{ t('duties.hours.event.export') }}
          </Button>
          <Button size="sm" data-testid="btn-add-hours" @click="addEntry()">
            <Plus />
            {{ t('duties.hours.event.add') }}
          </Button>
        </div>
      </div>
    </CardHeader>

    <CardContent class="space-y-3">
      <p v-if="rows.length === 0" class="text-sm text-muted-foreground">
        {{ t('duties.hours.event.empty') }}
      </p>

      <Table v-else>
        <TableHeader>
          <TableRow>
            <TableHead>{{ t('duties.hours.event.volunteer') }}</TableHead>
            <TableHead class="text-right max-[379px]:hidden">{{
              t('duties.hours.event.shifts')
            }}</TableHead>
            <TableHead class="hidden text-right sm:table-cell">
              {{ t('duties.hours.event.shiftHours') }}
            </TableHead>
            <TableHead class="hidden text-right sm:table-cell">
              {{ t('duties.hours.event.manual') }}
            </TableHead>
            <TableHead class="text-right">{{ t('duties.hours.event.total') }}</TableHead>
            <TableHead class="w-10 px-0">
              <span class="sr-only">{{ t('common.selection.actions') }}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="row in rows"
            :key="rowKey(row)"
            class="cursor-pointer"
            data-testid="event-hours-row"
            @click="openDetail(row)"
          >
            <TableCell class="whitespace-normal">
              <p class="flex flex-wrap items-center gap-2">
                <span class="font-medium">{{ displayName(row) }}</span>
                <!-- Never a member, so "former member" would be wrong for them. -->
                <GuestTag v-if="row.is_guest" />
              </p>
              <p v-if="!row.role && !row.is_guest" class="text-xs text-muted-foreground">
                {{ t('duties.hours.event.formerMember') }}
              </p>
            </TableCell>
            <TableCell class="text-right tabular-nums max-[379px]:hidden">{{
              row.shift_count
            }}</TableCell>
            <TableCell class="hidden text-right tabular-nums sm:table-cell">
              {{ hoursLabel(row.shift_minutes) }}
            </TableCell>
            <TableCell class="hidden text-right tabular-nums sm:table-cell">
              {{ hoursLabel(row.manual_minutes) }}
            </TableCell>
            <TableCell class="text-right font-semibold tabular-nums">
              {{ hoursLabel(row.total_minutes) }}
            </TableCell>
            <!-- The row is only a bigger target for the mouse; this is the control. -->
            <TableCell class="px-0 py-1 text-right">
              <Button
                variant="ghost"
                size="icon"
                class="text-muted-foreground"
                :aria-label="t('duties.hours.event.openDetails', { name: displayName(row) })"
                data-testid="event-hours-open"
                @click.stop="openDetail(row)"
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>

      <p v-if="untimedCount > 0" class="flex items-center gap-1.5 text-xs text-muted-foreground">
        <AlertTriangle class="h-3.5 w-3.5 shrink-0" />
        {{ t('duties.hours.event.untimed', { count: untimedCount }, untimedCount) }}
      </p>
    </CardContent>
  </Card>

  <ResponsiveDialog v-model:open="detailOpen">
    <ResponsiveDialogContent dialog-class="sm:max-w-lg">
      <ResponsiveDialogHeader>
        <ResponsiveDialogTitle>
          {{ t('duties.hours.detail.title', { name: detail ? displayName(detail.summary) : '' }) }}
        </ResponsiveDialogTitle>
        <ResponsiveDialogDescription v-if="detail" class="text-left">
          {{
            t('duties.hours.detail.description', {
              total: hoursLabel(detail.summary.total_minutes),
              shifts: hoursLabel(detail.summary.shift_minutes),
              manual: hoursLabel(detail.summary.manual_minutes),
            })
          }}
        </ResponsiveDialogDescription>
      </ResponsiveDialogHeader>

      <ResponsiveDialogBody class="max-h-[60vh] overflow-y-auto pb-2">
        <div v-if="!detail" class="py-6 text-center text-sm text-muted-foreground">
          {{ t('common.states.loading') }}
        </div>
        <HoursBreakdown v-else :detail="detail" can-edit @edit="editEntry" @delete="deleteEntry" />
      </ResponsiveDialogBody>

      <ResponsiveDialogFooter v-if="detail?.summary.role">
        <Button @click="addEntry(detail.summary.user_id)">
          <Plus />
          {{ t('duties.hours.event.add') }}
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>

  <WorkLogFormDialog
    v-model:open="formOpen"
    :event-id="eventId"
    :members="members"
    :user-id="formUserId"
    :entry="formEntry"
    @saved="afterChange"
  />
</template>
