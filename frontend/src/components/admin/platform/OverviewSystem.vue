<script setup lang="ts">
import { computed } from 'vue'

import { useI18n } from 'vue-i18n'

import type { AdminSystem } from '@/client/types.gen'

/**
 * How this deployment is set up: version, whether the database is up to date,
 * how sign-up works, and which switches are on. The version falls back to the
 * one the frontend was built with (the API has none in development).
 */
const props = defineProps<{ system: AdminSystem }>()

const { t } = useI18n()

interface Row {
  key: string
  label: string
  value: string
  tone?: 'good' | 'bad'
}

const onOff = (on: boolean) => (on ? t('adminPlatform.common.on') : t('adminPlatform.common.off'))

const rows = computed<Row[]>(() => {
  const s = props.system
  const mode = s.registration_mode
  const knownMode = mode === 'open' || mode === 'approval' || mode === 'invite'
  const storage = s.storage_backend
  return [
    {
      key: 'version',
      label: t('adminPlatform.overview.system.version'),
      value: s.app_version ?? __APP_VERSION__,
    },
    {
      key: 'database',
      label: t('adminPlatform.overview.system.database'),
      value:
        s.migrations_current === null
          ? t('adminPlatform.overview.system.databaseUnknown')
          : s.migrations_current
            ? `✓ ${t('adminPlatform.overview.system.databaseCurrent')}`
            : t('adminPlatform.overview.system.databaseBehind'),
      tone: s.migrations_current === null ? undefined : s.migrations_current ? 'good' : 'bad',
    },
    {
      key: 'registration',
      label: t('adminPlatform.overview.system.registration'),
      value: knownMode ? t(`adminPlatform.overview.registrationModes.${mode}`) : mode,
    },
    {
      key: 'bot-protection',
      label: t('adminPlatform.overview.system.botProtection'),
      value: onOff(s.turnstile_enabled),
    },
    {
      key: 'emails',
      label: t('adminPlatform.overview.system.emails'),
      value: s.emails_configured
        ? t('adminPlatform.overview.system.emailsOn')
        : t('adminPlatform.overview.system.emailsOff'),
      tone: s.emails_configured ? undefined : 'bad',
    },
    {
      key: 'sandbox',
      label: t('adminPlatform.overview.system.sandbox'),
      value: s.sandbox_enabled
        ? t('adminPlatform.overview.system.sandboxOn', { minutes: s.sandbox_ttl_minutes })
        : onOff(false),
    },
    {
      key: 'shared-lists',
      label: t('adminPlatform.overview.system.sharedLists'),
      value: onOff(s.shared_lists_enabled),
    },
    {
      key: 'storage',
      label: t('adminPlatform.overview.system.storage'),
      value:
        storage === 'postgres' || storage === 's3'
          ? t(`adminPlatform.overview.storageBackends.${storage}`)
          : storage,
    },
    {
      key: 'error-reports',
      label: t('adminPlatform.overview.system.errorReports'),
      value: onOff(s.sentry_enabled),
    },
  ]
})

const TONE = { good: 'text-primary', bad: 'text-destructive' } as const
</script>

<template>
  <section
    aria-labelledby="overview-system-heading"
    class="rounded-xl border bg-card p-5 text-card-foreground shadow-sm"
    data-testid="overview-system"
  >
    <h2 id="overview-system-heading" class="mb-2 text-lg font-semibold">
      {{ t('adminPlatform.overview.system.title') }}
    </h2>
    <dl class="grid grid-cols-[minmax(0,1fr)_auto] text-sm">
      <template v-for="row in rows" :key="row.key">
        <dt class="border-t py-2.5 pr-3 text-muted-foreground">{{ row.label }}</dt>
        <dd
          class="border-t py-2.5 text-right font-semibold"
          :class="row.tone ? TONE[row.tone] : undefined"
          :data-testid="`overview-system-${row.key}`"
        >
          {{ row.value }}
        </dd>
      </template>
    </dl>
  </section>
</template>
