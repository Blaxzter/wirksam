<script setup lang="ts">
import { ref } from 'vue'

import { Check, UserCheck, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { avatarUrlFor } from '@/composables/useAvatarUrl'
import { useDialog } from '@/composables/useDialog'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import Badge from '@/components/ui/badge/Badge.vue'
import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

import type { EventJoinRequestRead } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { rememberPlace } from '@/lib/keep-focus'
import { initials } from '@/lib/utils'

const props = defineProps<{
  eventId: string
  requests: EventJoinRequestRead[]
}>()

const emit = defineEmits<{ updated: [] }>()

const { t } = useI18n()
const { post } = useAuthenticatedClient()
const { confirmDestructive } = useDialog()

const busyId = ref<string | null>(null)
/** The requests whose long message is unfolded. */
const unfolded = ref(new Set<string>())

const personName = (request: EventJoinRequestRead) => request.user_name ?? request.user_email ?? ''

/** More than about four lines on a phone, so it starts folded there. */
const isLong = (message: string) => message.length > 180 || message.split('\n').length > 4

function toggleMessage(id: string) {
  if (!unfolded.value.delete(id)) unfolded.value.add(id)
}

function avatarSrc(request: EventJoinRequestRead): string | undefined {
  return avatarUrlFor({ id: request.user_id, avatar_etag: request.user_avatar_etag }) ?? undefined
}

async function decide(request: EventJoinRequestRead, approve: boolean) {
  if (busyId.value) return
  const keepFocus = rememberPlace(document.activeElement)
  if (!approve) {
    const confirmed = await confirmDestructive({
      title: t('duties.events.joinRequests.declineConfirmTitle', { name: personName(request) }),
      text: t('duties.events.joinRequests.declineConfirmText'),
      confirmText: t('duties.events.joinRequests.decline'),
    })
    if (!confirmed) return
  }
  busyId.value = request.id
  try {
    await post({
      url: `/events/${props.eventId}/join-requests/${request.id}/decide`,
      body: { approve, role: 'member' },
    })
    emit('updated')
    // The row goes with its buttons.
    keepFocus()
    toast.success(
      approve
        ? t('duties.events.joinRequests.approved', { name: personName(request) })
        : t('duties.events.joinRequests.declined'),
    )
  } catch (error) {
    toastApiError(error)
  } finally {
    busyId.value = null
  }
}
</script>

<template>
  <Card data-testid="section-join-requests">
    <CardHeader>
      <div class="flex items-center justify-between gap-2">
        <div class="space-y-1">
          <CardTitle as="h2" class="flex items-center gap-2">
            <UserCheck class="h-5 w-5 shrink-0" />
            {{ t('duties.events.joinRequests.title') }}
          </CardTitle>
          <CardDescription>{{ t('duties.events.joinRequests.subtitle') }}</CardDescription>
        </div>
        <Badge v-if="requests.length > 0" variant="secondary" data-testid="join-requests-count">
          {{ requests.length }}
        </Badge>
      </div>
    </CardHeader>

    <CardContent class="space-y-1.5">
      <p
        v-if="requests.length === 0"
        class="text-sm text-muted-foreground"
        data-testid="join-requests-empty"
      >
        {{ t('duties.events.joinRequests.empty') }}
      </p>

      <div
        v-for="request in requests"
        :key="request.id"
        class="grid grid-cols-1 gap-3 rounded-md border px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
        data-testid="join-request-row"
      >
        <div class="flex min-w-0 items-center gap-3">
          <Avatar class="size-7">
            <AvatarImage v-if="avatarSrc(request)" :src="avatarSrc(request)!" />
            <AvatarFallback class="text-xs">{{ initials(personName(request)) }}</AvatarFallback>
          </Avatar>
          <div class="min-w-0">
            <p class="truncate text-sm leading-tight font-medium">{{ personName(request) }}</p>
            <p v-if="request.user_name" class="truncate text-xs text-muted-foreground">
              {{ request.user_email }}
            </p>
          </div>
        </div>

        <!-- What the person wrote, whole: it is what the decision rests on. -->
        <div v-if="request.message" class="min-w-0 space-y-1 sm:order-last sm:col-span-2">
          <blockquote class="rounded-md bg-muted px-3 py-2 text-sm">
            <!-- Clamped inside the padding, or half of the fifth line shows in it. -->
            <p
              :id="`join-message-${request.id}`"
              class="break-words whitespace-pre-line"
              :class="
                isLong(request.message) && !unfolded.has(request.id) ? 'max-sm:line-clamp-4' : ''
              "
              data-testid="join-request-message"
            >
              {{ request.message }}
            </p>
          </blockquote>
          <Button
            v-if="isLong(request.message)"
            variant="link"
            size="sm"
            class="h-6 px-0 sm:hidden"
            :aria-expanded="unfolded.has(request.id)"
            :aria-controls="`join-message-${request.id}`"
            @click="toggleMessage(request.id)"
          >
            {{
              unfolded.has(request.id)
                ? t('duties.events.joinRequests.showLess')
                : t('duties.events.joinRequests.showMore')
            }}
          </Button>
        </div>

        <!-- The same order as a team's requests: the way in stands last. -->
        <div class="flex items-center gap-2 max-sm:*:flex-1 max-[359px]:[&_svg]:hidden">
          <Button
            variant="outline"
            size="sm"
            class="aria-disabled:opacity-50"
            data-testid="btn-decline-request"
            :aria-disabled="busyId === request.id || undefined"
            @click="decide(request, false)"
          >
            <X />
            {{ t('duties.events.joinRequests.decline') }}
          </Button>
          <Button
            size="sm"
            class="aria-disabled:opacity-50"
            data-testid="btn-approve-request"
            :aria-disabled="busyId === request.id || undefined"
            @click="decide(request, true)"
          >
            <Check />
            {{ t('duties.events.joinRequests.approve') }}
          </Button>
        </div>
      </div>
    </CardContent>
  </Card>
</template>
