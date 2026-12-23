<script setup lang="ts">
import { BarChart3, Calendar, TrendingUp, Users } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

import { useReportNumbers } from '@/components/admin/reporting/useReportNumbers'

import type { ReportingOverviewStats } from '@/client/types.gen'

defineProps<{
  overview: ReportingOverviewStats
}>()

const { t } = useI18n()
const { formatCount, formatRate } = useReportNumbers()
</script>

<template>
  <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
    <Card>
      <CardHeader>
        <div class="flex items-center justify-between">
          <CardTitle as="h2" class="text-sm font-medium">
            {{ t('admin.reporting.overview.totalBookings') }}
          </CardTitle>
          <BarChart3 class="size-4 text-muted-foreground" />
        </div>
      </CardHeader>
      <CardContent>
        <div class="text-2xl font-bold">{{ formatCount(overview.total_bookings) }}</div>
        <p class="text-xs text-muted-foreground">
          {{
            t('admin.reporting.overview.confirmedCount', {
              n: formatCount(overview.confirmed_bookings),
            })
          }}
          ·
          {{
            t('admin.reporting.overview.cancelledCount', {
              n: formatCount(overview.cancelled_bookings),
            })
          }}
        </p>
      </CardContent>
    </Card>

    <Card data-testid="stat-fill-rate">
      <CardHeader>
        <div class="flex items-center justify-between">
          <CardTitle as="h2" class="text-sm font-medium">
            {{ t('admin.reporting.overview.fillRate') }}
          </CardTitle>
          <TrendingUp class="size-4 text-muted-foreground" />
        </div>
      </CardHeader>
      <CardContent>
        <div class="text-2xl font-bold">{{ formatRate(overview.fill_rate) }}</div>
        <p class="text-xs text-muted-foreground">
          {{
            t('admin.reporting.overview.capacityOf', {
              booked: formatCount(overview.confirmed_bookings),
              capacity: formatCount(overview.total_shift_capacity),
            })
          }}
        </p>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <div class="flex items-center justify-between">
          <CardTitle as="h2" class="text-sm font-medium">
            {{ t('admin.reporting.overview.totalTasks') }}
          </CardTitle>
          <Calendar class="size-4 text-muted-foreground" />
        </div>
      </CardHeader>
      <CardContent>
        <div class="text-2xl font-bold">{{ formatCount(overview.total_tasks) }}</div>
        <p class="text-xs text-muted-foreground">
          {{
            t(
              'admin.reporting.overview.shiftCount',
              { n: formatCount(overview.total_shifts) },
              overview.total_shifts,
            )
          }}
          ·
          {{
            t('admin.reporting.overview.filledCount', { n: formatCount(overview.filled_shifts) })
          }}
        </p>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <div class="flex items-center justify-between">
          <CardTitle as="h2" class="text-sm font-medium">
            {{ t('admin.reporting.overview.activeVolunteers') }}
          </CardTitle>
          <Users class="size-4 text-muted-foreground" />
        </div>
      </CardHeader>
      <CardContent>
        <div class="text-2xl font-bold">{{ formatCount(overview.active_volunteers) }}</div>
        <p class="text-xs text-muted-foreground">
          {{
            t('admin.reporting.overview.volunteersOf', {
              n: formatCount(overview.total_volunteers),
            })
          }}
          ·
          {{
            t('admin.reporting.overview.cancellationShare', {
              rate: formatRate(overview.cancellation_rate),
            })
          }}
        </p>
      </CardContent>
    </Card>
  </div>
</template>
