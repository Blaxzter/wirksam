<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { Check, Copy, Link2, Mail, Send, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'
import { useDialog } from '@/composables/useDialog'

import Badge from '@/components/ui/badge/Badge.vue'
import Button from '@/components/ui/button/Button.vue'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import Label from '@/components/ui/label/Label.vue'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import Separator from '@/components/ui/separator/Separator.vue'
import Textarea from '@/components/ui/textarea/Textarea.vue'

import { joinNames } from '@/components/events/teams/teamHelpers'

import type { EventInvitationBulkResult, EventInvitationRead } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { looksLikeEmail } from '@/lib/email'
import { type AssignableEventRole, roleLabelKey } from '@/lib/event-roles'
import { rememberPlace } from '@/lib/keep-focus'
import { parseServerDate } from '@/lib/server-time'

const props = defineProps<{
  eventId: string
  invitations: EventInvitationRead[]
}>()

const emit = defineEmits<{ updated: [] }>()

const { t, locale } = useI18n()
const { post, delete: del } = useAuthenticatedClient()
const { confirmDestructive } = useDialog()

const emails = ref('')
const role = ref<AssignableEventRole>('member')
const sending = ref(false)
const creatingLink = ref(false)
const revokingId = ref<string | null>(null)
const copiedToken = ref<string | null>(null)

/** Split on commas, semicolons, whitespace or newlines — however it was pasted. */
const parsedEmails = computed(() =>
  emails.value
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean),
)

/** Parts that are no address, named at the field once sending was tried. */
const invalidEmails = ref<string[]>([])
watch(emails, () => (invalidEmails.value = []))
const emailsField = ref<InstanceType<typeof Textarea> | null>(null)

const emailInvites = computed(() => props.invitations.filter((i) => i.email))
const linkInvites = computed(() => props.invitations.filter((i) => !i.email))

/** Past its date, so it no longer works; the server still lists it until it is withdrawn. */
function isExpired(invitation: EventInvitationRead): boolean {
  const expires = parseServerDate(invitation.expires_at)
  return !!expires && expires <= new Date()
}

/** "Jan 5, 2027": the last day an invitation works; '' when it never ends. */
function expiryDate(invitation: EventInvitationRead): string {
  return (
    parseServerDate(invitation.expires_at)?.toLocaleDateString(locale.value, {
      dateStyle: 'medium',
    }) ?? ''
  )
}

function inviteUrl(token: string): string {
  return `${window.location.origin}/invite/${token}`
}

/** "Bar and Grill": the tasks an invitation asks the person to be in charge of. */
function taskNames(invitation: EventInvitationRead): string {
  return joinNames(
    (invitation.tasks ?? []).map((task) => task.name),
    locale.value,
  )
}

async function sendInvites() {
  if (parsedEmails.value.length === 0 || sending.value) return
  invalidEmails.value = parsedEmails.value.filter((email) => !looksLikeEmail(email))
  if (invalidEmails.value.length > 0) {
    await nextTick()
    ;(emailsField.value?.$el as HTMLElement | undefined)?.focus()
    return
  }
  sending.value = true
  try {
    const res = await post<{ data: EventInvitationBulkResult }>({
      url: `/events/${props.eventId}/invitations/bulk`,
      body: { emails: parsedEmails.value, role: role.value },
    })
    const {
      created,
      skipped_existing_members = [],
      skipped_already_invited = [],
      skipped_rate_limited = [],
    } = res.data

    if (created.length > 0) {
      toast.success(t('duties.events.invitations.sent', { count: created.length }, created.length))
    }
    // Skips are informational, not failures — say so plainly rather than
    // letting a partially-applied batch look like it worked completely.
    const skipped = [...skipped_existing_members, ...skipped_already_invited]
    if (skipped.length > 0) {
      toast.info(t('duties.events.invitations.skipped', { emails: skipped.join(', ') }))
    }
    // Refused by the daily limits: not sent, so worth trying again later.
    if (skipped_rate_limited.length > 0) {
      toast.warning(
        t('duties.events.invitations.skippedRateLimited', {
          emails: skipped_rate_limited.join(', '),
        }),
      )
    }

    emails.value = ''
    emit('updated')
  } catch (error) {
    toastApiError(error)
  } finally {
    sending.value = false
  }
}

async function createShareLink() {
  if (creatingLink.value) return
  creatingLink.value = true
  try {
    const res = await post<{ data: EventInvitationRead }>({
      url: `/events/${props.eventId}/invitations`,
      body: { role: role.value },
    })
    emit('updated')
    const until = expiryDate(res.data)
    await copyLink(
      res.data.token,
      until ? t('duties.events.invitations.linkWorksUntil', { date: until }) : undefined,
    )
  } catch (error) {
    toastApiError(error)
  } finally {
    creatingLink.value = false
  }
}

async function copyLink(token: string, description?: string) {
  try {
    await navigator.clipboard.writeText(inviteUrl(token))
    copiedToken.value = token
    toast.success(t('duties.events.invitations.linkCopied'), { description })
    setTimeout(() => {
      if (copiedToken.value === token) copiedToken.value = null
    }, 2000)
  } catch {
    // Clipboard can be blocked (insecure context, denied permission) — show
    // the URL so it can still be copied by hand.
    toast.info(inviteUrl(token), { description })
  }
}

async function revoke(invitation: EventInvitationRead) {
  if (revokingId.value) return
  const keepFocus = rememberPlace(document.activeElement)
  // A mail can be sent again; a link may already hang on a notice board.
  if (!invitation.email && !isExpired(invitation)) {
    const confirmed = await confirmDestructive({
      title: t('duties.events.invitations.revokeLinkTitle'),
      text: t('duties.events.invitations.revokeLinkText'),
      confirmText: t('duties.events.invitations.revokeLinkAction'),
    })
    if (!confirmed) return
  }
  revokingId.value = invitation.id
  try {
    await del({ url: `/events/${props.eventId}/invitations/${invitation.id}` })
    emit('updated')
    // The row goes with its button.
    keepFocus()
    toast.success(t('duties.events.invitations.revoked'))
  } catch (error) {
    toastApiError(error)
  } finally {
    revokingId.value = null
  }
}
</script>

<template>
  <Card data-testid="section-event-invitations">
    <CardHeader>
      <div class="space-y-1">
        <CardTitle as="h2" class="flex items-center gap-2">
          <Mail class="h-5 w-5 shrink-0" />
          {{ t('duties.events.invitations.title') }}
        </CardTitle>
        <CardDescription>{{ t('duties.events.invitations.subtitle') }}</CardDescription>
      </div>
    </CardHeader>

    <CardContent class="space-y-4">
      <div class="space-y-2">
        <Label for="invite-emails">{{ t('duties.events.invitations.emailsLabel') }}</Label>
        <Textarea
          id="invite-emails"
          ref="emailsField"
          v-model="emails"
          data-testid="input-invite-emails"
          rows="2"
          :placeholder="t('duties.events.invitations.emailsPlaceholder')"
          :aria-invalid="invalidEmails.length > 0 || undefined"
          :aria-describedby="
            invalidEmails.length > 0
              ? 'invite-emails-error invite-emails-hint'
              : 'invite-emails-hint'
          "
        />
        <p
          v-if="invalidEmails.length > 0"
          id="invite-emails-error"
          class="text-sm break-words text-destructive"
          data-testid="invite-emails-error"
        >
          {{
            t(
              'duties.events.invitations.invalidEmails',
              { emails: invalidEmails.join(', ') },
              invalidEmails.length,
            )
          }}
        </p>
        <p id="invite-emails-hint" class="text-xs text-muted-foreground">
          {{ t('duties.events.invitations.emailsHint') }}
        </p>
      </div>

      <div class="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div class="space-y-2 sm:w-40">
          <Label for="invite-role">{{ t('duties.events.invitations.roleLabel') }}</Label>
          <Select v-model="role">
            <SelectTrigger id="invite-role" class="w-full" data-testid="invite-role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="member">{{ t(roleLabelKey('member')) }}</SelectItem>
              <SelectItem value="admin">{{ t(roleLabelKey('admin')) }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="flex flex-1 flex-wrap gap-2">
          <!-- aria-disabled: a button that goes grey under the click drops the focus. -->
          <Button
            class="aria-disabled:opacity-50"
            data-testid="btn-send-invites"
            :aria-disabled="parsedEmails.length === 0 || sending || undefined"
            @click="sendInvites"
          >
            <Send />
            {{
              parsedEmails.length > 1
                ? t('duties.events.invitations.sendMany', { count: parsedEmails.length })
                : t('duties.events.invitations.send')
            }}
          </Button>
          <Button
            variant="outline"
            class="aria-disabled:opacity-50"
            data-testid="btn-create-share-link"
            :aria-disabled="creatingLink || undefined"
            @click="createShareLink"
          >
            <Link2 />
            {{ t('duties.events.invitations.createLink') }}
          </Button>
        </div>
      </div>

      <template v-if="linkInvites.length > 0">
        <Separator />
        <div class="space-y-1.5">
          <h3 class="text-sm font-medium">{{ t('duties.events.invitations.linksTitle') }}</h3>
          <div
            v-for="invitation in linkInvites"
            :key="invitation.id"
            class="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2"
            data-testid="share-link-row"
          >
            <div class="min-w-0">
              <div class="flex min-w-0 items-center gap-2">
                <Link2 class="h-4 w-4 shrink-0 text-muted-foreground" />
                <code class="truncate text-xs">{{ inviteUrl(invitation.token) }}</code>
              </div>
              <p
                v-if="isExpired(invitation)"
                class="mt-1 text-xs text-muted-foreground"
                data-testid="invitation-expired-hint"
              >
                {{ t('duties.events.invitations.expiredLinkHint') }}
              </p>
              <p
                v-else-if="expiryDate(invitation)"
                class="mt-1 text-xs text-muted-foreground"
                data-testid="share-link-valid-until"
              >
                {{ t('duties.events.invitations.validUntil', { date: expiryDate(invitation) }) }}
              </p>
            </div>
            <div class="flex items-center gap-2 max-sm:w-full">
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <Badge
                  v-if="isExpired(invitation)"
                  variant="destructive"
                  data-testid="invitation-expired"
                >
                  {{ t('duties.events.expired') }}
                </Badge>
                <Badge variant="outline">{{ t(roleLabelKey(invitation.role)) }}</Badge>
                <Badge variant="secondary">
                  {{
                    t(
                      'duties.events.invitations.uses',
                      { count: invitation.use_count ?? 0 },
                      invitation.use_count ?? 0,
                    )
                  }}
                </Badge>
              </div>
              <Button
                v-if="!isExpired(invitation)"
                variant="ghost"
                size="icon"
                class="size-7 max-sm:ml-auto"
                :aria-label="t('duties.events.invitations.copyLink')"
                @click="copyLink(invitation.token)"
              >
                <Check v-if="copiedToken === invitation.token" class="h-3.5 w-3.5" />
                <Copy v-else class="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                :class="isExpired(invitation) ? 'max-sm:ml-auto' : ''"
                class="size-7 text-muted-foreground hover:text-destructive aria-disabled:opacity-50"
                data-testid="btn-revoke-link"
                :aria-disabled="revokingId === invitation.id || undefined"
                :aria-label="t('duties.events.invitations.revoke')"
                @click="revoke(invitation)"
              >
                <X class="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </template>

      <template v-if="emailInvites.length > 0">
        <Separator />
        <div class="space-y-1.5">
          <h3 class="text-sm font-medium">{{ t('duties.events.invitations.pendingTitle') }}</h3>
          <div
            v-for="invitation in emailInvites"
            :key="invitation.id"
            class="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2"
            data-testid="pending-invite-row"
          >
            <div class="min-w-0">
              <p class="truncate text-sm">{{ invitation.email }}</p>
              <p
                v-if="invitation.tasks?.length"
                class="text-xs text-muted-foreground"
                data-testid="pending-invite-tasks"
              >
                {{ t('duties.events.invitations.forTasks', { tasks: taskNames(invitation) }) }}
              </p>
              <p
                v-if="isExpired(invitation)"
                class="text-xs text-muted-foreground"
                data-testid="invitation-expired-hint"
              >
                {{ t('duties.events.invitations.expiredEmailHint') }}
              </p>
            </div>
            <div class="flex items-center gap-2 max-sm:w-full">
              <Badge
                v-if="isExpired(invitation)"
                variant="destructive"
                data-testid="invitation-expired"
              >
                {{ t('duties.events.expired') }}
              </Badge>
              <Badge variant="outline">{{ t(roleLabelKey(invitation.role)) }}</Badge>
              <Button
                variant="ghost"
                size="icon"
                class="size-7 text-muted-foreground max-sm:ml-auto hover:text-destructive aria-disabled:opacity-50"
                data-testid="btn-revoke-invite"
                :aria-disabled="revokingId === invitation.id || undefined"
                :aria-label="t('duties.events.invitations.revoke')"
                @click="revoke(invitation)"
              >
                <X class="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </template>

      <p
        v-if="invitations.length === 0"
        class="text-sm text-muted-foreground"
        data-testid="invitations-empty"
      >
        {{ t('duties.events.invitations.empty') }}
      </p>
    </CardContent>
  </Card>
</template>
