<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { Loader2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { avatarUrlFor } from '@/composables/useAvatarUrl'
import { useCriticalConfirm } from '@/composables/useCriticalConfirm'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import Button from '@/components/ui/button/Button.vue'
import Input from '@/components/ui/input/Input.vue'
import Label from '@/components/ui/label/Label.vue'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
} from '@/components/ui/responsive-dialog'

import CriticalConfirmFields from '@/components/admin/platform/CriticalConfirmFields.vue'
import CriticalConfirmHeader from '@/components/admin/platform/CriticalConfirmHeader.vue'

import type { AdminDeleteUser, UserOwnedContent, UserRead } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'

/**
 * Delete an account, a critical superadmin action: what it still owns is
 * handed to someone first, and the reason and password (unless confirmed on
 * this device in the last 10 minutes) go below, in the same dialog, so
 * dialogs never stack. The dialog sends `DELETE /admin/users/{id}` itself and
 * emits `done` once the account is gone.
 */
const props = defineProps<{
  open: boolean
  user: UserRead | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  done: []
}>()

const { t } = useI18n()
const { get, delete: del } = useAuthenticatedClient()
const authStore = useAuthStore()
const confirm = useCriticalConfirm()

const ownedContent = ref<UserOwnedContent | null>(null)
const ownedLoading = ref(false)
/** The counts could not be loaded: without them nothing may be deleted, so offer to try again. */
const ownedFailed = ref(false)

const transferChoice = ref<'me' | 'other'>('me')
const allUsers = ref<UserRead[]>([])
const usersLoading = ref(false)
const userSearchQuery = ref('')
const selectedTargetId = ref<string | null>(null)

const needsTransfer = computed(() => (ownedContent.value?.total ?? 0) > 0)

const filteredUsers = computed(() => {
  const q = userSearchQuery.value.toLowerCase().trim()
  return allUsers.value
    .filter((u) => u.id !== props.user?.id && u.id !== authStore.profile?.id)
    .filter(
      (u) =>
        !q || (u.name ?? '').toLowerCase().includes(q) || (u.email ?? '').toLowerCase().includes(q),
    )
})

/** Who takes over what the account owns; `undefined` when it owns nothing. */
const transferTarget = computed<string | undefined>(() => {
  if (!needsTransfer.value) return undefined
  if (transferChoice.value === 'me') return authStore.profile?.id
  return selectedTargetId.value ?? undefined
})

const canConfirm = computed(() => {
  if (ownedLoading.value || !ownedContent.value || !confirm.canSubmit) return false
  return !needsTransfer.value || !!transferTarget.value
})

const loadOwnedContent = async (userId: string) => {
  ownedLoading.value = true
  ownedFailed.value = false
  ownedContent.value = null
  try {
    const response = await get<{ data: UserOwnedContent }>({
      url: `/users/${userId}/owned-content`,
    })
    ownedContent.value = response.data
  } catch {
    // Shown in the dialog, with a button to try again.
    ownedFailed.value = true
  } finally {
    ownedLoading.value = false
  }
}

const loadUsers = async () => {
  if (allUsers.value.length > 0) return
  usersLoading.value = true
  try {
    const response = await get<{ data: { items: UserRead[] } }>({
      url: '/users/',
      query: { status_filter: 'active', limit: 200 },
    })
    allUsers.value = response.data.items
  } catch (error) {
    toastApiError(error)
  } finally {
    usersLoading.value = false
  }
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    transferChoice.value = 'me'
    userSearchQuery.value = ''
    selectedTargetId.value = null
    allUsers.value = []
    void confirm.open()
    if (props.user) void loadOwnedContent(props.user.id)
  },
)

watch(transferChoice, (choice) => {
  if (choice === 'other') void loadUsers()
})

function close(value: boolean) {
  // Not halfway through the request: its answer decides what happens next.
  if (!value && confirm.submitting) return
  emit('update:open', value)
}

const submit = async () => {
  const user = props.user
  if (!user || !canConfirm.value) return
  const transferTo = transferTarget.value
  try {
    // `send` returns the response, so a 204 still counts as done.
    const response = await confirm.submit((body) => {
      const payload: AdminDeleteUser = { ...body, transfer_to_user_id: transferTo ?? null }
      return del({ url: `/admin/users/${user.id}`, body: payload })
    })
    if (!response) return
    emit('done')
    emit('update:open', false)
  } catch (error) {
    // `user.owns_content` (it took something on since the counts loaded) or a
    // refused transfer target: the counts are fetched again to show the choice.
    toastApiError(error)
    void loadOwnedContent(user.id)
  }
}
</script>

<template>
  <ResponsiveDialog :open="props.open" @update:open="close">
    <ResponsiveDialogContent data-testid="delete-user-dialog">
      <CriticalConfirmHeader :title="t('admin.users.deleteDialogTitle')">
        <template #description>
          {{
            needsTransfer
              ? t('admin.users.deleteTransferDescription', {
                  name: props.user?.name ?? props.user?.email,
                })
              : t('admin.users.deleteDialogDescription', {
                  name: props.user?.name ?? props.user?.email,
                })
          }}
        </template>
      </CriticalConfirmHeader>

      <ResponsiveDialogBody class="space-y-4 pb-2">
        <div v-if="ownedLoading" class="flex items-center gap-2 py-2 text-sm text-muted-foreground">
          <Loader2 class="h-4 w-4 animate-spin" />
          {{ t('common.states.loading') }}
        </div>

        <div
          v-else-if="ownedFailed"
          role="alert"
          class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          data-testid="owned-content-error"
        >
          <span>{{ t('adminPlatform.common.loadError') }}</span>
          <Button
            size="sm"
            variant="outline"
            data-testid="owned-content-retry"
            @click="props.user && loadOwnedContent(props.user.id)"
          >
            {{ t('adminPlatform.common.retry') }}
          </Button>
        </div>

        <div v-else-if="needsTransfer && ownedContent" class="space-y-4">
          <div class="flex flex-wrap gap-2 text-sm">
            <span
              v-if="ownedContent.events > 0"
              class="rounded-md border bg-muted/50 px-2 py-1"
              data-testid="owned-events-count"
            >
              {{ t('admin.users.ownedEvents', { count: ownedContent.events }) }}
            </span>
            <span
              v-if="ownedContent.tasks > 0"
              class="rounded-md border bg-muted/50 px-2 py-1"
              data-testid="owned-tasks-count"
            >
              {{ t('admin.users.ownedTasks', { count: ownedContent.tasks }) }}
            </span>
          </div>

          <RadioGroup v-model="transferChoice" class="gap-2">
            <div class="flex items-center gap-2">
              <RadioGroupItem id="transfer-me" value="me" />
              <Label for="transfer-me" class="font-normal">
                {{ t('admin.users.transferToMe') }}
              </Label>
            </div>
            <div class="flex items-center gap-2">
              <RadioGroupItem id="transfer-other" value="other" />
              <Label for="transfer-other" class="font-normal">
                {{ t('admin.users.transferToOther') }}
              </Label>
            </div>
          </RadioGroup>

          <div v-if="transferChoice === 'other'" class="space-y-2">
            <Input
              v-model="userSearchQuery"
              :placeholder="t('admin.users.searchPlaceholder')"
              data-testid="transfer-user-search"
            />
            <div
              v-if="usersLoading"
              class="flex items-center gap-2 py-2 text-sm text-muted-foreground"
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              {{ t('common.states.loading') }}
            </div>
            <div
              v-else-if="filteredUsers.length > 0"
              class="max-h-48 divide-y overflow-y-auto rounded-md border"
            >
              <button
                v-for="candidate in filteredUsers"
                :key="candidate.id"
                type="button"
                class="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-muted/50"
                :class="selectedTargetId === candidate.id ? 'bg-muted' : ''"
                :aria-pressed="selectedTargetId === candidate.id"
                @click="selectedTargetId = candidate.id"
              >
                <Avatar class="size-7 shrink-0">
                  <AvatarImage v-if="avatarUrlFor(candidate)" :src="avatarUrlFor(candidate)!" />
                  <AvatarFallback class="text-xs">
                    {{ (candidate.name ?? candidate.email ?? '?').slice(0, 2).toUpperCase() }}
                  </AvatarFallback>
                </Avatar>
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium leading-none">
                    {{ candidate.name ?? candidate.email }}
                  </p>
                  <p v-if="candidate.name" class="truncate text-xs text-muted-foreground">
                    {{ candidate.email }}
                  </p>
                </div>
              </button>
            </div>
            <p v-else class="text-sm text-muted-foreground">
              {{ t('admin.users.transferNoResults') }}
            </p>
          </div>
        </div>

        <CriticalConfirmFields :confirm="confirm" @submit="submit" />
      </ResponsiveDialogBody>

      <ResponsiveDialogFooter>
        <Button variant="outline" :disabled="confirm.submitting" @click="close(false)">
          {{ t('common.actions.cancel') }}
        </Button>
        <Button
          variant="destructive"
          :disabled="!canConfirm"
          :aria-busy="confirm.submitting ? 'true' : undefined"
          data-testid="critical-confirm-submit"
          @click="submit"
        >
          <Loader2 v-if="confirm.submitting" class="size-4 animate-spin" aria-hidden="true" />
          {{ needsTransfer ? t('admin.users.transferAndDelete') : t('admin.users.delete') }}
        </Button>
      </ResponsiveDialogFooter>
    </ResponsiveDialogContent>
  </ResponsiveDialog>
</template>
