<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import { Clock, Crown, LogOut, ShieldCheck, UserMinus, Users } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { avatarUrlFor } from '@/composables/useAvatarUrl'
import type { CriticalConfirmBody } from '@/composables/useCriticalConfirm'
import { useDialog } from '@/composables/useDialog'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import Badge from '@/components/ui/badge/Badge.vue'
import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import Label from '@/components/ui/label/Label.vue'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import CriticalConfirmDialog from '@/components/admin/platform/CriticalConfirmDialog.vue'

import type { AdminAssignOwner, EventMemberRead } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { type AssignableEventRole, type EventRole, roleLabelKey } from '@/lib/event-roles'
import { formatHours } from '@/lib/format'
import { rememberPlace } from '@/lib/keep-focus'
import { initials } from '@/lib/utils'

const props = defineProps<{
  eventId: string
  members: EventMemberRead[]
  /** True when the viewer is an owner or admin of this event. */
  canEdit?: boolean
  /** True when the viewer owns the event — gates transfer and stricter actions. */
  isOwner?: boolean
  /** Worked minutes per user id. Admins only; omitted, no badge is shown. */
  hoursByUser?: Record<string, number>
}>()

const emit = defineEmits<{
  updated: []
  left: []
}>()

const { t } = useI18n()
const { patch, delete: del, post } = useAuthenticatedClient()
const { confirm, confirmDestructive } = useDialog()
const authStore = useAuthStore()

const busyUserId = ref<string | null>(null)
const transferTargetId = ref<string>('')
const transferring = ref(false)

const myUserId = computed(() => authStore.profile?.id ?? null)

/** Members eligible to take over the event — anyone but the current owner. */
const transferCandidates = computed(() => props.members.filter((m) => m.role !== 'owner'))

/**
 * A superadmin who does not own the event: the owner's hand-over refuses
 * them, so they choose the owner through the platform route, with a reason
 * and the password. Its effect differs too: one owner, every other owner
 * becomes an organiser.
 */
const viaPlatform = computed(() => authStore.ownsOnlyAsSuperadmin(props.eventId))
const platformTransferOpen = ref(false)
/** Who the open platform dialog is about; kept while it closes, after the choice is cleared. */
const platformTarget = ref<{ id: string; name: string } | null>(null)
/** Whether the new owner is told, as on the platform's own hand-over (on by default). */
const platformNotify = ref(true)
const notifyId = `${useId()}-notify`
watch(platformTransferOpen, (open) => {
  if (open) platformNotify.value = true
})
const transferTargetName = computed(() => {
  const target = props.members.find((m) => m.user_id === transferTargetId.value)
  return target?.name ?? target?.email ?? ''
})

function avatarSrc(member: EventMemberRead): string | undefined {
  return avatarUrlFor({ id: member.user_id, avatar_etag: member.avatar_etag }) ?? undefined
}

async function changeRole(member: EventMemberRead, role: AssignableEventRole) {
  if (member.role === role) return
  busyUserId.value = member.user_id
  try {
    await patch({
      url: `/events/${props.eventId}/members/${member.user_id}`,
      body: { role },
    })
    emit('updated')
    toast.success(t('duties.events.members.roleChanged'))
  } catch (error) {
    toastApiError(error)
  } finally {
    busyUserId.value = null
  }
}

async function removeMember(member: EventMemberRead) {
  if (busyUserId.value) return
  const keepFocus = rememberPlace(document.activeElement)
  const wasMe = member.user_id === myUserId.value
  const name = member.name ?? member.email
  const confirmed = await confirmDestructive(
    wasMe
      ? {
          title: t('duties.events.members.leaveConfirmTitle'),
          text: t('duties.events.members.leaveConfirmText'),
          confirmText: t('duties.events.members.leaveConfirmAction'),
        }
      : {
          title: t('duties.events.members.removeConfirmTitle', { name }),
          text: t('duties.events.members.removeConfirmText'),
          confirmText: t('duties.events.members.removeConfirmAction'),
        },
  )
  if (!confirmed) return

  busyUserId.value = member.user_id
  try {
    await del({ url: `/events/${props.eventId}/members/${member.user_id}` })
    toast.success(wasMe ? t('duties.events.members.left') : t('duties.events.members.removed'))
    if (wasMe) emit('left')
    else emit('updated')
    keepFocus()
  } catch (error) {
    toastApiError(error)
  } finally {
    busyUserId.value = null
  }
}

async function transferOwnership() {
  if (!transferTargetId.value) return
  if (viaPlatform.value) {
    platformTarget.value = { id: transferTargetId.value, name: transferTargetName.value }
    platformTransferOpen.value = true
    return
  }
  const name = transferTargetName.value
  const confirmed = await confirm({
    title: t('duties.events.members.transferConfirmTitle', { name }),
    text: t('duties.events.members.transferConfirmText', { name }),
    confirmText: t('duties.events.members.transferAction'),
  })
  if (!confirmed) return

  transferring.value = true
  try {
    await post({
      url: `/events/${props.eventId}/transfer-ownership`,
      body: { new_owner_id: transferTargetId.value },
    })
    transferTargetId.value = ''
    await reloadMyRoles()
    emit('updated')
    toast.success(t('duties.events.members.ownershipTransferred'))
  } catch (error) {
    toastApiError(error)
  } finally {
    transferring.value = false
  }
}

async function sendPlatformTransfer(body: CriticalConfirmBody) {
  if (!platformTarget.value) return
  const payload: AdminAssignOwner = {
    ...body,
    user_id: platformTarget.value.id,
    notify: platformNotify.value,
  }
  await post({ url: `/admin/events/${props.eventId}/owner`, body: payload })
}

/**
 * A hand-over changes the viewer's own role in the event too (the owner's
 * makes them an organiser, the platform one may make them owner or take it
 * away). The screens choose the owner's or the platform route by that role,
 * so the profile is loaded again before anything else is offered.
 */
async function reloadMyRoles() {
  try {
    await authStore.loadProfile()
  } catch {
    // Logged by the store. The hand-over itself went through.
  }
}

async function onPlatformTransferred() {
  transferTargetId.value = ''
  await reloadMyRoles()
  emit('updated')
  toast.success(t('duties.events.members.ownershipTransferred'))
}

function roleIcon(role: EventRole) {
  if (role === 'owner') return Crown
  if (role === 'admin') return ShieldCheck
  return Users
}
</script>

<template>
  <Card data-testid="section-event-members">
    <CardHeader>
      <div class="space-y-1">
        <CardTitle as="h2" class="flex items-center gap-2">
          <Users class="h-5 w-5 shrink-0" />
          {{ t('duties.events.members.title') }}
        </CardTitle>
        <CardDescription>{{ t('duties.events.members.subtitle') }}</CardDescription>
      </div>
    </CardHeader>

    <CardContent class="space-y-4">
      <p v-if="members.length === 0" class="text-sm text-muted-foreground">
        {{ t('duties.events.members.empty') }}
      </p>

      <div v-else class="space-y-1.5">
        <div
          v-for="member in members"
          :key="member.user_id"
          class="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2"
          data-testid="event-member-row"
          :data-role="member.role"
        >
          <div class="flex min-w-0 items-center gap-3">
            <Avatar class="size-7">
              <AvatarImage v-if="avatarSrc(member)" :src="avatarSrc(member)!" />
              <AvatarFallback class="text-xs">{{
                initials(member.name ?? member.email)
              }}</AvatarFallback>
            </Avatar>
            <div class="min-w-0">
              <p class="truncate text-sm leading-tight font-medium">
                {{ member.name ?? member.email }}
                <span v-if="member.user_id === myUserId" class="text-muted-foreground">
                  {{ t('duties.events.members.you') }}
                </span>
              </p>
              <p v-if="member.name" class="truncate text-xs text-muted-foreground">
                {{ member.email }}
              </p>
            </div>
          </div>

          <div class="flex max-w-full min-w-0 items-center gap-2">
            <Badge
              v-if="hoursByUser && hoursByUser[member.user_id]"
              variant="outline"
              class="gap-1 tabular-nums"
              :title="t('duties.hours.memberBadge')"
              data-testid="member-hours-badge"
            >
              <Clock class="h-3 w-3" />
              {{ t('duties.hours.unit', { value: formatHours(hoursByUser[member.user_id]!) }) }}
            </Badge>

            <!-- The owner's role is fixed; it moves only through a transfer. -->
            <Badge v-if="member.role === 'owner'" variant="secondary" class="gap-1">
              <Crown class="h-3 w-3" />
              {{ t(roleLabelKey('owner')) }}
            </Badge>

            <Select
              v-else-if="canEdit"
              :model-value="member.role"
              :disabled="busyUserId === member.user_id"
              @update:model-value="(role) => changeRole(member, role as AssignableEventRole)"
            >
              <SelectTrigger
                size="sm"
                class="w-32 min-w-0 shrink text-xs"
                data-testid="member-role"
                :aria-label="
                  t('duties.events.members.changeRoleFor', { name: member.name ?? member.email })
                "
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="admin">{{ t(roleLabelKey('admin')) }}</SelectItem>
                <SelectItem value="member">{{ t(roleLabelKey('member')) }}</SelectItem>
              </SelectContent>
            </Select>

            <Badge v-else variant="outline" class="gap-1">
              <component :is="roleIcon(member.role)" class="h-3 w-3" />
              {{ t(roleLabelKey(member.role)) }}
            </Badge>

            <Button
              v-if="member.user_id === myUserId && member.role !== 'owner'"
              variant="ghost"
              size="sm"
              class="text-muted-foreground hover:text-destructive"
              data-testid="btn-leave-event"
              :disabled="busyUserId === member.user_id"
              @click="removeMember(member)"
            >
              <LogOut />
              {{ t('duties.events.members.leave') }}
            </Button>
            <Button
              v-else-if="canEdit && member.role !== 'owner'"
              variant="ghost"
              size="icon"
              class="size-7 text-muted-foreground hover:text-destructive aria-disabled:opacity-50"
              data-testid="btn-remove-member"
              :aria-disabled="busyUserId === member.user_id || undefined"
              :aria-label="t('duties.events.members.remove', { name: member.name ?? member.email })"
              @click="removeMember(member)"
            >
              <UserMinus class="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      <!-- Handing the event on. Owner-only, and never leaves it ownerless. -->
      <div
        v-if="isOwner && transferCandidates.length > 0"
        class="space-y-2 rounded-md border border-dashed p-3"
        data-testid="transfer-ownership"
      >
        <p class="text-sm font-medium">{{ t('duties.events.members.transferTitle') }}</p>
        <p class="text-xs text-muted-foreground" data-testid="transfer-hint">
          {{
            viaPlatform
              ? t('duties.events.members.platformTransfer.hint')
              : t('duties.events.members.transferHint')
          }}
        </p>
        <div class="flex flex-col gap-2 sm:flex-row">
          <Select v-model="transferTargetId">
            <SelectTrigger
              class="w-full min-w-0 sm:flex-1"
              data-testid="transfer-target"
              :aria-label="t('duties.events.members.transferTitle')"
            >
              <SelectValue :placeholder="t('duties.events.members.transferPlaceholder')" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="m in transferCandidates" :key="m.user_id" :value="m.user_id">
                {{ m.name ?? m.email }}
              </SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            data-testid="btn-transfer-ownership"
            :disabled="!transferTargetId || transferring"
            @click="transferOwnership"
          >
            <Crown />
            {{ t('duties.events.members.transferAction') }}
          </Button>
        </div>
      </div>
    </CardContent>

    <CriticalConfirmDialog
      v-if="viaPlatform"
      v-model:open="platformTransferOpen"
      :title="
        t('duties.events.members.platformTransfer.title', { name: platformTarget?.name ?? '' })
      "
      :confirm-label="t('adminPlatform.events.assign.confirm')"
      :action="sendPlatformTransfer"
      @done="onPlatformTransferred"
    >
      <template #description>
        <i18n-t keypath="duties.events.members.platformTransfer.description" scope="global">
          <template #name>
            <strong class="font-semibold text-foreground">{{ platformTarget?.name }}</strong>
          </template>
        </i18n-t>
      </template>
      <div class="flex items-center gap-3">
        <Checkbox
          :id="notifyId"
          :model-value="platformNotify"
          class="size-5"
          data-testid="platform-transfer-notify"
          @update:model-value="(value) => (platformNotify = value === true)"
        />
        <Label :for="notifyId" class="font-normal">
          {{ t('adminPlatform.events.assign.notify') }}
        </Label>
      </div>
    </CriticalConfirmDialog>
  </Card>
</template>
