<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useFormatters } from '@/composables/useFormatters'
import { useTableQuery } from '@/composables/useTableQuery'

import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import LoadError from '@/components/admin/platform/LoadError.vue'
import ListPagination from '@/components/data-table/ListPagination.vue'

import type { AdminAuditPage, AdminAuditRead } from '@/client/types.gen'
import {
  AUDIT_ACTIONS,
  type AuditAction,
  auditActionLabel,
  auditActionTone,
  auditConfirmation,
  auditTarget,
  auditTime,
} from '@/lib/admin-platform'

/**
 * The admin log (`GET /admin/audit`): every change a superadmin made and every
 * look at personal data, newest first, 50 to a page, filtered by action. Page
 * and action stay in the URL (`log_page`, `log_filter`). A table from tablet
 * width up, one card per row on a phone.
 */
const PAGE_SIZE = 50
const ALL = 'all'
type ActionFilter = AuditAction | typeof ALL

const { t, locale } = useI18n()
const { get } = useAuthenticatedClient()
const { hour12 } = useFormatters()
const isDesktop = useMediaQuery('(min-width: 768px)')

// The endpoint has one fixed order, so the sort never reaches the URL.
const table = useTableQuery<'default', ActionFilter>({
  prefix: 'log',
  sortKeys: ['default'],
  defaultSort: 'default',
  filters: [ALL, ...AUDIT_ACTIONS],
  defaultFilter: ALL,
  pageSize: PAGE_SIZE,
})
const action = computed<ActionFilter>({
  get: () => table.filter.value ?? ALL,
  set: (value) => (table.filter.value = value),
})

const rows = ref<AdminAuditRead[]>([])
const total = ref(0)
const loading = ref(false)
const loaded = ref(false)
const failed = ref(false)
const now = ref(new Date())

let latest = 0

async function load() {
  const request = ++latest
  loading.value = true
  failed.value = false
  const { status_filter, skip, limit } = table.params.value
  try {
    const response = await get<{ data: AdminAuditPage }>({
      url: '/admin/audit',
      query: {
        skip,
        limit,
        ...(status_filter && status_filter !== ALL ? { action: status_filter } : {}),
      },
    })
    if (request !== latest) return
    rows.value = response.data.items
    total.value = response.data.total
    now.value = new Date()
    loaded.value = true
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

const options = computed(() =>
  AUDIT_ACTIONS.map((value) => ({ value, label: auditActionLabel(value, t) })),
)

const TONE = {
  destructive: 'bg-destructive/10 text-destructive',
  positive: 'bg-primary/10 text-primary',
  neutral: 'bg-muted text-foreground',
} as const

const chipClass = (row: AdminAuditRead) => TONE[auditActionTone(row.action)]

function confirmedText(row: AdminAuditRead): string {
  const how = auditConfirmation(row)
  return how ? t(`adminPlatform.audit.confirmed.${how}`) : ''
}

const emptyText = computed(() =>
  action.value === ALL ? t('adminPlatform.audit.empty') : t('adminPlatform.audit.emptyFiltered'),
)
</script>

<template>
  <section
    id="admin-log"
    aria-labelledby="admin-log-heading"
    class="flex scroll-mt-20 flex-col gap-3"
    data-testid="audit-log"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
      <h2 id="admin-log-heading" tabindex="-1" class="text-xl font-semibold outline-none">
        {{ t('adminPlatform.audit.title') }}
      </h2>
      <p class="text-sm text-muted-foreground">{{ t('adminPlatform.audit.intro') }}</p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <Label for="audit-action-filter" class="text-sm">{{ t('adminPlatform.audit.filter') }}</Label>
      <Select v-model="action">
        <SelectTrigger
          id="audit-action-filter"
          class="w-full sm:w-72"
          data-testid="audit-action-filter"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem :value="ALL">{{ t('adminPlatform.audit.allActions') }}</SelectItem>
          <SelectItem
            v-for="option in options"
            :key="option.value"
            :value="option.value"
            :data-testid="`audit-action-option-${option.value}`"
          >
            {{ option.label }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <LoadError v-if="failed" data-testid="audit-log-error" @retry="load" />

    <div v-else-if="!loaded" class="space-y-2 rounded-xl border bg-card p-4">
      <Skeleton v-for="i in 5" :key="i" class="h-8 w-full" />
    </div>

    <p
      v-else-if="rows.length === 0"
      class="rounded-xl border bg-card p-4 text-sm text-muted-foreground"
      data-testid="audit-log-empty"
    >
      {{ emptyText }}
    </p>

    <div
      v-else
      class="transition-opacity"
      :class="loading ? 'opacity-60' : undefined"
      :aria-busy="loading"
    >
      <div v-if="isDesktop" class="overflow-hidden rounded-xl border bg-card">
        <Table data-testid="audit-log-table">
          <TableHeader>
            <TableRow class="bg-muted/60 hover:bg-muted/60">
              <TableHead class="w-[13%]">{{ t('adminPlatform.audit.columns.time') }}</TableHead>
              <TableHead class="w-[11%]">{{ t('adminPlatform.audit.columns.admin') }}</TableHead>
              <TableHead class="w-[20%]">{{ t('adminPlatform.audit.columns.action') }}</TableHead>
              <TableHead class="w-[22%]">{{ t('adminPlatform.audit.columns.target') }}</TableHead>
              <TableHead class="w-[22%]">{{ t('adminPlatform.audit.columns.reason') }}</TableHead>
              <TableHead class="w-[12%]">
                {{ t('adminPlatform.audit.columns.confirmed') }}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow
              v-for="row in rows"
              :key="row.id"
              class="align-top"
              :data-testid="`audit-row-${row.id}`"
            >
              <TableCell class="text-muted-foreground tabular-nums">
                {{ auditTime(row.created_at, now, locale, hour12) }}
              </TableCell>
              <TableCell class="font-semibold whitespace-normal">{{ row.actor_label }}</TableCell>
              <TableCell class="whitespace-normal">
                <span
                  class="inline-block rounded-md px-2 py-px text-xs font-semibold"
                  :class="chipClass(row)"
                  data-testid="audit-row-action"
                >
                  {{ auditActionLabel(row.action, t) }}
                </span>
              </TableCell>
              <TableCell class="break-words whitespace-normal" data-testid="audit-row-target">
                {{ auditTarget(row, t) }}
              </TableCell>
              <TableCell class="break-words whitespace-normal text-muted-foreground">
                <span v-if="row.reason">{{ row.reason }}</span>
                <template v-else>
                  <span aria-hidden="true">–</span>
                  <span class="sr-only">{{ t('adminPlatform.audit.noReason') }}</span>
                </template>
              </TableCell>
              <TableCell
                class="whitespace-normal"
                :class="
                  row.confirmed_by_password ? 'font-semibold text-primary' : 'text-muted-foreground'
                "
              >
                <template v-if="row.confirmed_by_password">{{ confirmedText(row) }}</template>
                <template v-else>
                  <span aria-hidden="true">–</span>
                  <span class="sr-only">{{ t('adminPlatform.audit.notConfirmed') }}</span>
                </template>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>

      <ul v-else class="flex flex-col gap-2" data-testid="audit-log-list">
        <li
          v-for="row in rows"
          :key="row.id"
          class="rounded-xl border bg-card p-4 text-sm"
          :data-testid="`audit-row-${row.id}`"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span
              class="inline-block rounded-md px-2 py-px text-xs font-semibold"
              :class="chipClass(row)"
              data-testid="audit-row-action"
            >
              {{ auditActionLabel(row.action, t) }}
            </span>
            <span class="text-xs text-muted-foreground tabular-nums">
              {{ auditTime(row.created_at, now, locale, hour12) }}
            </span>
          </div>
          <p class="mt-2 break-words" data-testid="audit-row-target">{{ auditTarget(row, t) }}</p>
          <dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
            <dt class="text-muted-foreground">{{ t('adminPlatform.audit.columns.admin') }}</dt>
            <dd class="font-semibold">{{ row.actor_label }}</dd>
            <template v-if="row.reason">
              <dt class="text-muted-foreground">{{ t('adminPlatform.audit.columns.reason') }}</dt>
              <dd class="break-words">{{ row.reason }}</dd>
            </template>
            <template v-if="row.confirmed_by_password">
              <dt class="text-muted-foreground">
                {{ t('adminPlatform.audit.columns.confirmed') }}
              </dt>
              <dd class="font-semibold text-primary">{{ confirmedText(row) }}</dd>
            </template>
          </dl>
        </li>
      </ul>
    </div>

    <ListPagination v-model:page="table.page.value" :total="total" :page-size="PAGE_SIZE" />
  </section>
</template>
