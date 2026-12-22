<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { Search, X } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useTableQuery } from '@/composables/useTableQuery'

import Button from '@/components/ui/button/Button.vue'
import Input from '@/components/ui/input/Input.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table'

import AssignOwnerDialog from '@/components/admin/platform/AssignOwnerDialog.vue'
import CriticalConfirmDialog from '@/components/admin/platform/CriticalConfirmDialog.vue'
import PlatformEventRow from '@/components/admin/platform/PlatformEventRow.vue'
import ListPagination from '@/components/data-table/ListPagination.vue'

import type {
  AdminCriticalConfirm,
  AdminEventCounts,
  AdminEventListResponse,
  AdminEventRow,
  AdminSetFeatured,
} from '@/client/types.gen'
import { quoted } from '@/lib/admin-platform'
import { toastApiError } from '@/lib/api-errors'

/**
 * Every event on the platform, for the superadmin (`/admin/events`): search by
 * name, chips for running / upcoming / past / without an active owner, 25 to a
 * page, all three kept in the URL (the overview's "View" link lands on
 * `?filter=no_owner`). Per row: open the event, feature it on the home page,
 * choose a new owner, delete it; the last two ask for a reason and the
 * password. A table from laptop width up, one card per event below.
 */
const FILTERS = ['all', 'running', 'upcoming', 'past', 'no_owner'] as const
type EventFilter = (typeof FILTERS)[number]
const PAGE_SIZE = 25
const SEARCH_DEBOUNCE_MS = 300

const { t } = useI18n()
const router = useRouter()
const { get, put, delete: del } = useAuthenticatedClient()
const isDesktop = useMediaQuery('(min-width: 1024px)')

// The endpoint has one fixed order, so the table has one sort key that never
// reaches the URL; only page, search and filter do.
const table = useTableQuery<'default', EventFilter>({
  sortKeys: ['default'],
  defaultSort: 'default',
  filters: FILTERS,
  defaultFilter: 'all',
  pageSize: PAGE_SIZE,
})

const rows = ref<AdminEventRow[]>([])
const total = ref(0)
const counts = ref<AdminEventCounts | null>(null)
/**
 * The counts of the last answer without a search, for the line under the
 * heading: the API counts only the matches while a search is on, and that
 * line reads as the platform's totals.
 */
const platformCounts = ref<AdminEventCounts | null>(null)
const loading = ref(false)
const loaded = ref(false)
const failed = ref(false)
const now = ref(new Date())
const busyId = ref<string | null>(null)
/** The search the shown rows answer, for the empty state. */
const shownQuery = ref('')

let latest = 0

async function load() {
  const request = ++latest
  loading.value = true
  failed.value = false
  const { status_filter, q, skip, limit } = table.params.value
  try {
    const response = await get<{ data: AdminEventListResponse }>({
      url: '/admin/events',
      query: { filter: status_filter ?? 'all', ...(q ? { q } : {}), skip, limit },
    })
    if (request !== latest) return
    rows.value = response.data.items
    total.value = response.data.total
    counts.value = response.data.counts
    if (!q) platformCounts.value = response.data.counts
    shownQuery.value = q ?? ''
    now.value = new Date()
    loaded.value = true
    // A delete can empty the last page: step back to the one before.
    table.clampTo(response.data.total)
  } catch {
    if (request !== latest) return
    failed.value = true
  } finally {
    if (request === latest) loading.value = false
  }
}

watch(table.params, load)
onMounted(load)

// ── Search ───────────────────────────────────────────────────────────────────

const searchInput = ref(table.q.value)
let searchTimer: ReturnType<typeof setTimeout> | null = null
watch(searchInput, (value) => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    table.q.value = value
  }, SEARCH_DEBOUNCE_MS)
})
// Back and forward change the search underneath the field.
watch(table.q, (value) => {
  if (value !== searchInput.value.trim()) searchInput.value = value
})

function clearSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  searchInput.value = ''
  table.q.value = ''
}

// ── Header and chips ─────────────────────────────────────────────────────────

const summary = computed(() => {
  const c = platformCounts.value
  if (!c) return ''
  const parts = [
    t('adminPlatform.events.summary.all', { count: c.all }, c.all),
    t('adminPlatform.events.summary.running', { count: c.running }, c.running),
    t('adminPlatform.events.summary.upcoming', { count: c.upcoming }, c.upcoming),
  ]
  if (c.no_owner > 0) parts.push(t('adminPlatform.events.summary.noOwner', { count: c.no_owner }))
  return parts.join(' · ')
})

const chips = computed(() =>
  FILTERS.map((value) => ({
    value,
    label: t(`adminPlatform.events.filters.${value}`),
    count: counts.value?.[value],
  })),
)

const range = computed(() => {
  if (total.value === 0) return ''
  const from = (table.page.value - 1) * PAGE_SIZE + 1
  const to = Math.min(total.value, from + rows.value.length - 1)
  return t('adminPlatform.events.range', { from, to, total: total.value })
})

const emptyText = computed(() => {
  if (shownQuery.value)
    return t('adminPlatform.events.emptySearch', { query: quoted(shownQuery.value, t) })
  if (table.filter.value !== 'all') return t('adminPlatform.events.emptyFilter')
  return t('adminPlatform.events.empty')
})

// ── Row actions ──────────────────────────────────────────────────────────────

function replaceRow(row: AdminEventRow) {
  const index = rows.value.findIndex((r) => r.id === row.id)
  if (index !== -1) rows.value[index] = row
}

function openEvent(event: AdminEventRow) {
  void router.push({ name: 'event-settings', params: { eventId: event.id } })
}

async function toggleFeatured(event: AdminEventRow) {
  busyId.value = event.id
  const body: AdminSetFeatured = { is_featured: !event.is_featured }
  try {
    const response = await put<{ data: AdminEventRow }>({
      url: `/admin/events/${event.id}/featured`,
      body,
    })
    replaceRow(response.data)
    toast.success(
      t(
        response.data.is_featured
          ? 'adminPlatform.events.toasts.featured'
          : 'adminPlatform.events.toasts.unfeatured',
        { event: quoted(event.name, t) },
      ),
    )
  } catch (error) {
    toastApiError(error)
  } finally {
    busyId.value = null
  }
}

const assignOpen = ref(false)
const assignEvent = ref<AdminEventRow | null>(null)

function openAssign(event: AdminEventRow) {
  assignEvent.value = event
  assignOpen.value = true
}

function onAssigned(row: AdminEventRow) {
  replaceRow(row)
  // The counts behind the chips may have moved ("without an owner").
  void load()
}

const deleteOpen = ref(false)
const deleteEvent = ref<AdminEventRow | null>(null)

function openDelete(event: AdminEventRow) {
  deleteEvent.value = event
  deleteOpen.value = true
}

async function sendDelete(body: AdminCriticalConfirm) {
  const event = deleteEvent.value
  if (!event) return
  await del({ url: `/admin/events/${event.id}`, body })
}

function onDeleted() {
  if (deleteEvent.value) {
    toast.success(
      t('adminPlatform.events.toasts.deleted', { event: quoted(deleteEvent.value.name, t) }),
    )
  }
  void load()
}
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-5">
    <header class="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <h1 data-testid="page-heading" class="text-2xl font-bold sm:text-3xl">
        {{ t('adminPlatform.nav.events') }}
      </h1>
      <p v-if="summary" class="text-sm text-muted-foreground" data-testid="platform-events-summary">
        {{ summary }}
      </p>
    </header>

    <div class="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div class="relative lg:flex-1">
        <Search
          class="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          v-model="searchInput"
          type="search"
          maxlength="100"
          :aria-label="t('adminPlatform.events.search.label')"
          :placeholder="t('adminPlatform.events.search.placeholder')"
          class="h-10 pr-9 pl-9"
          data-testid="platform-events-search"
        />
        <button
          v-if="searchInput"
          type="button"
          class="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          :aria-label="t('adminPlatform.events.search.clear')"
          @click="clearSearch"
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>
      <div
        role="group"
        :aria-label="t('adminPlatform.events.filters.label')"
        class="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-none lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:pb-0"
      >
        <Button
          v-for="chip in chips"
          :key="chip.value"
          :variant="table.filter.value === chip.value ? 'default' : 'outline'"
          size="sm"
          class="shrink-0 rounded-full"
          :aria-pressed="table.filter.value === chip.value"
          :data-testid="`platform-events-filter-${chip.value}`"
          @click="table.filter.value = chip.value"
        >
          {{ chip.label }}
          <span v-if="chip.count !== undefined" class="ml-1 text-xs tabular-nums opacity-70">
            {{ chip.count }}
          </span>
        </Button>
      </div>
    </div>

    <div
      v-if="failed"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm"
      data-testid="platform-events-error"
    >
      <span>{{ t('adminPlatform.common.loadError') }}</span>
      <Button size="sm" variant="outline" @click="load">
        {{ t('adminPlatform.common.retry') }}
      </Button>
    </div>

    <div
      v-else-if="!loaded"
      class="space-y-2 rounded-xl border bg-card p-4"
      data-testid="platform-events-loading"
    >
      <Skeleton v-for="i in 6" :key="i" class="h-10 w-full" />
    </div>

    <p
      v-else-if="rows.length === 0"
      class="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground"
      data-testid="platform-events-empty"
    >
      {{ emptyText }}
    </p>

    <div
      v-else
      class="transition-opacity"
      :class="loading ? 'opacity-60' : undefined"
      :aria-busy="loading"
    >
      <div v-if="isDesktop" class="overflow-x-auto rounded-xl border bg-card">
        <Table class="min-w-[880px] table-fixed" data-testid="platform-events-table">
          <TableHeader>
            <TableRow class="bg-muted/60 hover:bg-muted/60">
              <TableHead class="w-[23%] pl-4">{{
                t('adminPlatform.events.columns.event')
              }}</TableHead>
              <TableHead class="w-[15%]">{{ t('adminPlatform.events.columns.owner') }}</TableHead>
              <TableHead class="w-[14%]">{{ t('adminPlatform.events.columns.dates') }}</TableHead>
              <TableHead class="w-[9%]">
                {{ t('adminPlatform.events.columns.visibility') }}
              </TableHead>
              <TableHead class="w-[8%] text-right">
                {{ t('adminPlatform.events.columns.members') }}
              </TableHead>
              <TableHead class="w-[14%]">{{ t('adminPlatform.events.columns.booked') }}</TableHead>
              <TableHead class="w-[11%]">
                {{ t('adminPlatform.events.columns.lastActive') }}
              </TableHead>
              <TableHead class="w-[6%] pr-4">
                <span class="sr-only">{{ t('adminPlatform.events.columns.actions') }}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <PlatformEventRow
              v-for="row in rows"
              :key="row.id"
              :event="row"
              variant="table"
              :now="now"
              :busy="busyId === row.id"
              @open="openEvent"
              @toggle-featured="toggleFeatured"
              @assign-owner="openAssign"
              @delete="openDelete"
            />
          </TableBody>
        </Table>
      </div>
      <ul v-else class="flex flex-col gap-2" data-testid="platform-events-list">
        <PlatformEventRow
          v-for="row in rows"
          :key="row.id"
          :event="row"
          variant="card"
          :now="now"
          :busy="busyId === row.id"
          @open="openEvent"
          @toggle-featured="toggleFeatured"
          @assign-owner="openAssign"
          @delete="openDelete"
        />
      </ul>
    </div>

    <div
      v-if="loaded && !failed && total > 0"
      class="flex flex-col gap-2 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between"
    >
      <span class="shrink-0 tabular-nums" data-testid="platform-events-range">{{ range }}</span>
      <div class="min-w-0 sm:flex sm:flex-1 sm:justify-end">
        <ListPagination v-model:page="table.page.value" :total="total" :page-size="PAGE_SIZE" />
      </div>
    </div>

    <AssignOwnerDialog v-model:open="assignOpen" :event="assignEvent" @done="onAssigned" />

    <CriticalConfirmDialog
      v-model:open="deleteOpen"
      :title="t('adminPlatform.events.delete.title')"
      :confirm-label="t('adminPlatform.events.delete.confirm')"
      destructive
      :action="sendDelete"
      @done="onDeleted"
    >
      <template #description>
        <i18n-t keypath="adminPlatform.events.delete.description" scope="global">
          <template #event>
            <strong class="font-semibold text-foreground">
              {{ quoted(deleteEvent?.name ?? '', t) }}
            </strong>
          </template>
        </i18n-t>
      </template>
    </CriticalConfirmDialog>
  </div>
</template>
