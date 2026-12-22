<script setup lang="ts">
import { type Component, computed } from 'vue'

import { FlaskConical, Mail, Trash2, TriangleAlert, UserPlus } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import type { RouteLocationRaw } from 'vue-router'

import Button from '@/components/ui/button/Button.vue'

import type { AdminAttention } from '@/client/types.gen'
import { quoted, timeAgo } from '@/lib/admin-platform'

/**
 * "Needs attention" on the platform overview: only the blocks the API marks
 * `needs_attention`, each with what it is about and, where there is a page for
 * it, a way there. The API does not say why an event lost its owner, so the
 * line only says that nobody can manage it.
 */
const props = defineProps<{ attention: AdminAttention; now: Date }>()

const { t, locale } = useI18n()

type Tone = 'warning' | 'destructive' | 'muted'

interface Item {
  key: string
  icon: Component
  tone: Tone
  title: string
  /** One line, or one line per event for the mail limit. */
  details: string[]
  action?: { label: string; to: RouteLocationRaw; primary: boolean }
}

const ago = (iso: string | null) => (iso ? timeAgo(iso, props.now, t, locale.value) : '')

const items = computed<Item[]>(() => {
  const a = props.attention
  const out: Item[] = []

  const pending = a.pending_registrations
  if (pending.needs_attention) {
    const mode = t('adminPlatform.overview.attention.registrationMode', {
      mode: t(`adminPlatform.overview.registrationModes.${pending.registration_mode}`),
    })
    out.push({
      key: 'pending',
      icon: UserPlus,
      tone: 'warning',
      title: t('adminPlatform.overview.attention.pending', { count: pending.count }, pending.count),
      details: [
        [
          pending.oldest_at
            ? t('adminPlatform.overview.attention.oldest', { ago: ago(pending.oldest_at) })
            : '',
          mode,
        ]
          .filter(Boolean)
          .join(' · '),
      ],
      action: {
        label: t('adminPlatform.overview.attention.review'),
        to: { name: 'admin-users', query: { status: 'pending' } },
        primary: true,
      },
    })
  }

  const noOwner = a.events_without_owner
  if (noOwner.needs_attention) {
    const names = noOwner.sample.map((e) => quoted(e.name, t))
    const rest = noOwner.count - noOwner.sample.length
    if (rest > 0) names.push(t('adminPlatform.overview.attention.andMore', { count: rest }))
    out.push({
      key: 'no-owner',
      icon: TriangleAlert,
      tone: 'destructive',
      title: t('adminPlatform.overview.attention.noOwner', { count: noOwner.count }, noOwner.count),
      details: [
        [t('adminPlatform.overview.attention.noOwnerHint'), names.join(', ')]
          .filter(Boolean)
          .join(' · '),
      ],
      action: {
        label: t('adminPlatform.overview.attention.view'),
        to: { name: 'admin-events', query: { filter: 'no_owner' } },
        primary: false,
      },
    })
  }

  if (a.guest_mail_limit.length > 0) {
    out.push({
      key: 'mail-limit',
      icon: Mail,
      tone: 'warning',
      title: t('adminPlatform.overview.attention.mailLimit'),
      details: a.guest_mail_limit.map((hit) =>
        t('adminPlatform.overview.attention.mailLimitLine', {
          event: quoted(hit.event_name, t),
          sent: hit.mails_24h,
          limit: hit.limit,
        }),
      ),
    })
  }

  const storage = a.storage_deletions
  if (storage.needs_attention) {
    out.push({
      key: 'storage',
      icon: Trash2,
      tone: 'muted',
      title: t('adminPlatform.overview.attention.storage', { count: storage.count }, storage.count),
      details: [
        [
          storage.oldest_at
            ? t('adminPlatform.overview.attention.oldest', { ago: ago(storage.oldest_at) })
            : '',
          t('adminPlatform.overview.attention.storageBackend', {
            backend: t(`adminPlatform.overview.storageBackends.${storage.backend}`),
          }),
        ]
          .filter(Boolean)
          .join(' · '),
      ],
    })
  }

  const sandbox = a.sandbox
  if (sandbox.needs_attention) {
    out.push({
      key: 'sandbox',
      icon: FlaskConical,
      tone: 'muted',
      title: t('adminPlatform.overview.attention.sandbox', {
        active: sandbox.active,
        max: sandbox.max,
      }),
      details: [t('adminPlatform.overview.attention.sandboxHint', { max: sandbox.max })],
    })
  }

  return out
})

const TONE: Record<Tone, string> = {
  warning: 'bg-warning/15 text-warning',
  destructive: 'bg-destructive/10 text-destructive',
  muted: 'bg-muted text-muted-foreground',
}
</script>

<template>
  <section
    aria-labelledby="overview-attention-heading"
    class="rounded-xl border bg-card p-5 text-card-foreground shadow-sm"
    data-testid="overview-attention"
  >
    <div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 id="overview-attention-heading" class="text-lg font-semibold">
        {{ t('adminPlatform.overview.attention.title') }}
      </h2>
      <span
        v-if="items.length > 0"
        class="text-sm text-muted-foreground"
        data-testid="overview-attention-count"
      >
        {{
          t(
            'adminPlatform.overview.attention.openItems',
            { count: attention.open_items },
            attention.open_items,
          )
        }}
      </span>
    </div>

    <p
      v-if="items.length === 0"
      class="border-t pt-3 text-sm text-muted-foreground"
      data-testid="overview-attention-empty"
    >
      {{ t('adminPlatform.overview.attention.none') }}
    </p>
    <ul v-else class="flex flex-col">
      <li
        v-for="item in items"
        :key="item.key"
        :data-testid="`overview-attention-${item.key}`"
        class="flex items-center gap-3 border-t py-3"
      >
        <span
          aria-hidden="true"
          class="flex size-8 flex-none items-center justify-center rounded-lg"
          :class="TONE[item.tone]"
        >
          <component :is="item.icon" class="size-4" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="font-semibold">{{ item.title }}</p>
          <p
            v-for="(line, i) in item.details"
            :key="i"
            class="text-sm break-words text-muted-foreground"
          >
            {{ line }}
          </p>
        </div>
        <Button
          v-if="item.action"
          as-child
          size="sm"
          :variant="item.action.primary ? 'default' : 'outline'"
          class="flex-none"
        >
          <RouterLink :to="item.action.to" :data-testid="`overview-attention-${item.key}-link`">
            {{ item.action.label }}
          </RouterLink>
        </Button>
      </li>
    </ul>
  </section>
</template>
