<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from 'vue'

import { Search, X } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import { useAdminBadgeStore } from '@/stores/adminBadge'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import type { CriticalConfirmBody } from '@/composables/useCriticalConfirm'
import { useRegistrationPolicy } from '@/composables/useRegistrationPolicy'

import Button from '@/components/ui/button/Button.vue'
import Input from '@/components/ui/input/Input.vue'
import Label from '@/components/ui/label/Label.vue'
import Textarea from '@/components/ui/textarea/Textarea.vue'

import CriticalConfirmDialog from '@/components/admin/platform/CriticalConfirmDialog.vue'
import DeleteUserDialog from '@/components/admin/users/DeleteUserDialog.vue'
import RejectUserDialog from '@/components/admin/users/RejectUserDialog.vue'
import UserStatsCards from '@/components/admin/users/UserStatsCards.vue'
import UsersGroupedList from '@/components/admin/users/UsersGroupedList.vue'
import UsersTable from '@/components/admin/users/UsersTable.vue'
import ListPagination from '@/components/data-table/ListPagination.vue'
import StickyPageBar from '@/components/layout/StickyPageBar.vue'

import type {
  AdminCriticalConfirm,
  AdminSetPlatformAdmin,
  AdminSuspendUser,
  UserCounts,
  UserListResponse,
  UserRead,
} from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'

type StatusFilter = 'all' | 'pending' | 'active' | 'rejected' | 'suspended'

const PAGE_SIZE = 20
const SEARCH_DEBOUNCE_MS = 300

const { t } = useI18n()
const { get, patch, post, put } = useAuthenticatedClient()
const { policy } = useRegistrationPolicy()
/** The count of waiting registrations on the nav entry; a decision here changes it. */
const adminBadge = useAdminBadgeStore()

const isDesktop = useMediaQuery('(min-width: 768px)')

const users = ref<UserRead[]>([])
const counts = ref<UserCounts>({ all: 0, active: 0, pending: 0, rejected: 0, suspended: 0 })
const loading = ref(false)
const updatingId = ref<string | null>(null)

const searchInput = ref('')
const searchQuery = ref('')
const STATUS_FILTERS: readonly StatusFilter[] = [
  'all',
  'pending',
  'active',
  'rejected',
  'suspended',
]
const route = useRoute()
const router = useRouter()
/**
 * `?status=pending` opens on the queue (the overview's "Review" links here).
 * The chip that is on is kept in the address, so a reload or a copied link
 * opens the same list.
 */
const statusFilter = ref<StatusFilter>(
  STATUS_FILTERS.find((s) => s === route.query.status) ?? 'all',
)
const currentPage = ref(1)

const showRejectDialog = ref(false)
const rejectingUser = ref<UserRead | null>(null)
const isRejecting = ref(false)
/** Whether the reason dialog turns a signup away or explains a suspension. */
const reasonMode = ref<'registration' | 'suspension'>('registration')

/**
 * The approval queue only exists on a deployment running
 * `REGISTRATION_MODE=approval`. Elsewhere its filters and cards would always
 * read zero, so they are left out — unless someone is still in it from a time
 * the mode was on, in which case they must stay reachable.
 */
const showQueue = computed(
  () => policy.value?.mode === 'approval' || counts.value.pending > 0 || counts.value.rejected > 0,
)

const showDeleteDialog = ref(false)
const deletingUser = ref<UserRead | null>(null)

/**
 * Deactivating, activating and the platform admin role are critical: each
 * goes through the password confirmation (`CriticalConfirmDialog`) and its
 * `/admin/users` route, with a reason for the admin log.
 */
type CriticalKind = 'suspend' | 'reinstate' | 'grantAdmin' | 'revokeAdmin'
const criticalKind = ref<CriticalKind>('suspend')
const criticalUser = ref<UserRead | null>(null)
const showCriticalDialog = ref(false)
/** What a deactivated person reads; optional, and sent to them when given. */
const suspendMessage = ref('')
const suspendMessageId = `${useId()}-suspend-message`
const MESSAGE_MAX = 1000

const displayName = (user: UserRead | null) => user?.name ?? user?.email ?? ''

const currentTotal = computed(() => counts.value[statusFilter.value])

const currentSectionLabel = computed(() => {
  const keys: Record<StatusFilter, string> = {
    all: 'admin.users.sections.all',
    pending: 'admin.users.sections.pending',
    active: 'admin.users.sections.active',
    rejected: 'admin.users.sections.rejected',
    suspended: 'admin.users.sections.suspended',
  }
  return t(keys[statusFilter.value])
})

const statusOptions = computed<Array<{ value: StatusFilter; label: string; count: number }>>(() => [
  { value: 'all', label: t('admin.users.filters.all'), count: counts.value.all },
  ...(showQueue.value
    ? [
        {
          value: 'pending' as const,
          label: t('admin.users.filters.pending'),
          count: counts.value.pending,
        },
      ]
    : []),
  {
    value: 'active',
    label: t('admin.users.filters.active'),
    count: counts.value.active,
  },
  ...(showQueue.value
    ? [
        {
          value: 'rejected' as const,
          label: t('admin.users.filters.rejected'),
          count: counts.value.rejected,
        },
      ]
    : []),
  {
    value: 'suspended',
    label: t('admin.users.filters.suspended'),
    count: counts.value.suspended,
  },
])

const replaceUser = (updated: UserRead) => {
  const idx = users.value.findIndex((u) => u.id === updated.id)
  if (idx !== -1) users.value[idx] = updated
}

const loadUsers = async () => {
  loading.value = true
  try {
    const response = await get<{ data: UserListResponse }>({
      url: '/users/',
      query: {
        q: searchQuery.value || undefined,
        status_filter: statusFilter.value,
        skip: (currentPage.value - 1) * PAGE_SIZE,
        limit: PAGE_SIZE,
      },
    })
    users.value = response.data.items
    counts.value = response.data.counts
  } catch (error) {
    toastApiError(error)
  } finally {
    loading.value = false
  }
}

let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null
watch(searchInput, (value) => {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  searchDebounceTimer = setTimeout(() => {
    searchQuery.value = value.trim()
  }, SEARCH_DEBOUNCE_MS)
})

watch([searchQuery, statusFilter], () => {
  currentPage.value = 1
  void loadUsers()
})

watch(statusFilter, (status) => {
  const query = { ...route.query }
  if (status === 'all') delete query.status
  else query.status = status
  void router.replace({ query })
})

watch(currentPage, () => {
  void loadUsers()
})

const clearSearch = () => {
  searchInput.value = ''
  searchQuery.value = ''
}

const setStatus = (value: StatusFilter) => {
  statusFilter.value = value
}

const openCritical = (user: UserRead, kind: CriticalKind) => {
  criticalUser.value = user
  criticalKind.value = kind
  suspendMessage.value = ''
  showCriticalDialog.value = true
}

const toggleAdmin = (user: UserRead) =>
  openCritical(user, user.roles.includes('admin') ? 'revokeAdmin' : 'grantAdmin')

const toggleActive = (user: UserRead) =>
  openCritical(user, user.is_active ? 'suspend' : 'reinstate')

/** Sends the confirmed action; `CriticalConfirmDialog` shows the refusals. */
const sendCritical = async (confirmation: CriticalConfirmBody) => {
  const user = criticalUser.value
  if (!user) throw new Error('No account chosen')
  const base = `/admin/users/${user.id}`
  let response: { data: UserRead }
  switch (criticalKind.value) {
    case 'suspend': {
      const body: AdminSuspendUser = {
        ...confirmation,
        message: suspendMessage.value.trim() || null,
      }
      response = await post<{ data: UserRead }>({ url: `${base}/suspend`, body })
      break
    }
    case 'reinstate': {
      const body: AdminCriticalConfirm = confirmation
      response = await post<{ data: UserRead }>({ url: `${base}/reinstate`, body })
      break
    }
    default: {
      const body: AdminSetPlatformAdmin = {
        ...confirmation,
        is_admin: criticalKind.value === 'grantAdmin',
      }
      response = await put<{ data: UserRead }>({ url: `${base}/platform-admin`, body })
    }
  }
  return response.data
}

const CRITICAL_TOASTS: Record<CriticalKind, string> = {
  suspend: 'admin.users.deactivated',
  reinstate: 'admin.users.activated',
  grantAdmin: 'admin.users.grantedAdmin',
  revokeAdmin: 'admin.users.removedAdmin',
}

const onCriticalDone = async (result: unknown) => {
  const updated = result as UserRead
  replaceUser(updated)
  toast.success(t(CRITICAL_TOASTS[criticalKind.value], { name: displayName(updated) }))
  // Deactivating and activating move the account between the status filters.
  if (criticalKind.value === 'suspend' || criticalKind.value === 'reinstate') await loadUsers()
}

const approveUser = async (user: UserRead) => {
  updatingId.value = user.id
  try {
    const response = await post<{ data: UserRead }>({ url: `/users/${user.id}/approve` })
    replaceUser(response.data)
    toast.success(t('admin.users.approvedToast', { name: user.name ?? user.email }))
    void adminBadge.refresh()
    await loadUsers()
  } catch (error) {
    toastApiError(error)
  } finally {
    updatingId.value = null
  }
}

const openRejectDialog = (user: UserRead) => {
  rejectingUser.value = user
  reasonMode.value = 'registration'
  showRejectDialog.value = true
}

const openSuspendReasonDialog = (user: UserRead) => {
  rejectingUser.value = user
  reasonMode.value = 'suspension'
  showRejectDialog.value = true
}

const submitRejection = async (reason: string) => {
  if (!rejectingUser.value) return
  isRejecting.value = true
  const name = rejectingUser.value.name ?? rejectingUser.value.email
  try {
    // A waiting signup is rejected through the queue endpoint; a suspended
    // account only gets its reason recorded, which is also what sends the
    // "your account was suspended" notification.
    const response =
      reasonMode.value === 'registration'
        ? await post<{ data: UserRead }>({
            url: `/users/${rejectingUser.value.id}/reject`,
            body: { reason: reason || null },
          })
        : await patch<{ data: UserRead }>({
            url: `/users/${rejectingUser.value.id}`,
            body: { rejection_reason: reason || null },
          })
    replaceUser(response.data)
    toast.success(
      reasonMode.value === 'registration'
        ? t('admin.users.rejectedToast', { name })
        : t('admin.users.suspendReasonSaved', { name }),
    )
    showRejectDialog.value = false
    if (reasonMode.value === 'registration') void adminBadge.refresh()
    await loadUsers()
  } catch (error) {
    toastApiError(error)
  } finally {
    isRejecting.value = false
  }
}

const openDeleteDialog = (user: UserRead) => {
  deletingUser.value = user
  showDeleteDialog.value = true
}

const onDeleted = async () => {
  toast.success(t('admin.users.deletedToast', { name: displayName(deletingUser.value) }))
  // A waiting registration that is deleted leaves the queue the badge counts.
  if (deletingUser.value?.approval_status === 'pending') void adminBadge.refresh()
  await loadUsers()
}

onMounted(loadUsers)
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6">
    <div class="space-y-2">
      <h1 data-testid="page-heading" class="text-2xl sm:text-3xl font-bold">
        {{ t('admin.users.title') }}
      </h1>
      <p class="text-muted-foreground">{{ t('admin.users.subtitle') }}</p>
    </div>

    <UserStatsCards
      :total="counts.all"
      :active="counts.active"
      :pending="counts.pending"
      :rejected="counts.rejected"
      :suspended="counts.suspended"
      :show-queue="showQueue"
    />

    <div class="flex items-baseline justify-between pt-4">
      <h2 class="text-lg font-semibold">
        {{ currentSectionLabel }}
      </h2>
      <span class="text-sm text-muted-foreground">{{ currentTotal }}</span>
    </div>

    <!-- Search and status pinned under the top bar while the table scrolls.
         A sibling of the table rather than wrapped with the heading: a sticky
         element only sticks within its parent. -->
    <StickyPageBar class="-mt-5 space-y-3">
      <div class="relative">
        <Search class="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          v-model="searchInput"
          type="search"
          :placeholder="t('admin.users.searchPlaceholder')"
          :aria-label="t('admin.users.searchPlaceholder')"
          class="pl-9 pr-9"
          data-testid="users-search"
        />
        <button
          v-if="searchInput"
          type="button"
          class="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          :aria-label="t('common.actions.reset')"
          @click="clearSearch"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <div class="flex flex-wrap gap-2">
        <Button
          v-for="option in statusOptions"
          :key="option.value"
          :variant="statusFilter === option.value ? 'default' : 'outline'"
          size="sm"
          :data-testid="`users-status-${option.value}`"
          @click="setStatus(option.value)"
        >
          {{ option.label }}
          <span class="ml-1.5 text-xs">{{ option.count }}</span>
        </Button>
      </div>
    </StickyPageBar>

    <div v-if="loading && users.length === 0" class="py-12 text-center text-muted-foreground">
      {{ t('common.states.loading') }}
    </div>

    <template v-else>
      <UsersTable
        v-if="isDesktop"
        :users="users"
        :updating-id="updatingId"
        @approve="approveUser"
        @reject="openRejectDialog"
        @toggle-active="toggleActive"
        @suspend-reason="openSuspendReasonDialog"
        @toggle-admin="toggleAdmin"
        @delete="openDeleteDialog"
      />
      <UsersGroupedList
        v-else
        :users="users"
        :updating-id="updatingId"
        @approve="approveUser"
        @reject="openRejectDialog"
        @toggle-active="toggleActive"
        @suspend-reason="openSuspendReasonDialog"
        @toggle-admin="toggleAdmin"
        @delete="openDeleteDialog"
      />
    </template>

    <ListPagination v-model:page="currentPage" :total="currentTotal" :page-size="PAGE_SIZE" />

    <RejectUserDialog
      v-model:open="showRejectDialog"
      :user="rejectingUser"
      :loading="isRejecting"
      :mode="reasonMode"
      @confirm="submitRejection"
    />

    <DeleteUserDialog v-model:open="showDeleteDialog" :user="deletingUser" @done="onDeleted" />

    <CriticalConfirmDialog
      v-model:open="showCriticalDialog"
      :title="t(`admin.users.critical.${criticalKind}.title`)"
      :confirm-label="t(`admin.users.critical.${criticalKind}.confirm`)"
      :destructive="criticalKind === 'suspend' || criticalKind === 'revokeAdmin'"
      :action="sendCritical"
      @done="onCriticalDone"
    >
      <template #description>
        <i18n-t :keypath="`admin.users.critical.${criticalKind}.description`" scope="global">
          <template #name>
            <strong class="font-semibold text-foreground">{{ displayName(criticalUser) }}</strong>
          </template>
        </i18n-t>
      </template>
      <div v-if="criticalKind === 'suspend'" class="space-y-1.5">
        <Label :for="suspendMessageId" class="font-semibold">
          {{ t('admin.users.suspendMessageLabel', { name: displayName(criticalUser) }) }}
        </Label>
        <Textarea
          :id="suspendMessageId"
          v-model="suspendMessage"
          rows="2"
          :maxlength="MESSAGE_MAX"
          class="resize-none"
          :placeholder="t('admin.users.suspendMessagePlaceholder')"
          :aria-describedby="`${suspendMessageId}-hint`"
          data-testid="suspend-message"
        />
        <p :id="`${suspendMessageId}-hint`" class="text-sm text-muted-foreground">
          {{ t('admin.users.suspendMessageHint') }}
        </p>
      </div>
    </CriticalConfirmDialog>
  </div>
</template>
