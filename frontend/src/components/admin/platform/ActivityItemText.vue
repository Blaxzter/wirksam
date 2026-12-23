<script setup lang="ts">
import { computed } from 'vue'

import { I18nT, useI18n } from 'vue-i18n'

import type { ActivityItem } from '@/client/types.gen'
import { quoted } from '@/lib/admin-platform'

/**
 * One line of the platform feed, as words: "Event “Summer fair” created ·
 * owner M. Weber", "3 new accounts registered, 2 waiting for approval". Names
 * of events and lists are bold. People appear only as the short label the API
 * sends, guests only as a number.
 */
const props = defineProps<{ item: ActivityItem }>()

const { t } = useI18n()

const count = computed(() => props.item.count ?? 0)
const event = computed(() =>
  props.item.event_name
    ? quoted(props.item.event_name, t)
    : t('adminPlatform.activity.items.unnamed'),
)
const list = computed(() => quoted(props.item.list_title ?? '', t))

/** "3 new accounts registered, 2 waiting for approval": one string, so no stray space before the comma. */
const accounts = computed(() => {
  const registered = t(
    'adminPlatform.activity.items.accountsRegistered',
    { count: count.value },
    count.value,
  )
  const pending = props.item.pending_count ?? 0
  if (!pending) return registered
  return `${registered}, ${t('adminPlatform.activity.items.accountsPending', { count: pending }, pending)}`
})
</script>

<template>
  <span data-testid="activity-item-text">
    <template v-if="item.kind === 'event.created'">
      <I18nT
        :keypath="
          item.actor_label
            ? 'adminPlatform.activity.items.eventCreatedOwner'
            : 'adminPlatform.activity.items.eventCreated'
        "
        scope="global"
      >
        <template #event>
          <strong>{{ event }}</strong>
        </template>
        <template #owner
          ><span class="whitespace-nowrap">{{ item.actor_label }}</span></template
        >
      </I18nT>
    </template>

    <template v-else-if="item.kind === 'accounts.registered'">{{ accounts }}</template>

    <template v-else-if="item.kind === 'shared_list.signups'">
      <I18nT keypath="adminPlatform.activity.items.listSignups" :plural="count" scope="global">
        <template #count>{{ count }}</template>
        <template #list>
          <strong>{{ list }}</strong>
        </template>
      </I18nT>
      <template v-if="item.guest_count">
        ({{
          t(
            'adminPlatform.activity.items.listGuests',
            { count: item.guest_count },
            item.guest_count,
          )
        }})
      </template>
    </template>

    <template v-else-if="item.kind === 'help_request.created'">
      <I18nT keypath="adminPlatform.activity.items.helpRequest" scope="global">
        <template #event>
          <strong>{{ event }}</strong>
        </template>
      </I18nT>
      <template v-if="item.task_name"> · {{ item.task_name }}</template>
      · {{ t('adminPlatform.activity.items.helpReached', { count }, count) }}
    </template>

    <template v-else-if="item.kind === 'event.members_joined'">
      <I18nT keypath="adminPlatform.activity.items.membersJoined" :plural="count" scope="global">
        <template #count>{{ count }}</template>
        <template #event>
          <strong>{{ event }}</strong>
        </template>
      </I18nT>
    </template>
  </span>
</template>
