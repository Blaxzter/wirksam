<script setup lang="ts">
import { computed } from 'vue'

import { useI18n } from 'vue-i18n'

import { useAppConfig } from '@/composables/useAppConfig'

import { Card, CardContent } from '@/components/ui/card'

import LegalPage from '@/components/layout/preauth/LegalPage.vue'

const { t } = useI18n()
const config = useAppConfig()

const responsibleBlock = computed(() => {
  return [
    config.LEGAL_NAME,
    config.LEGAL_ADDRESS,
    config.LEGAL_CITY,
    t('preauth.impressum.country'),
  ]
    .filter(Boolean)
    .join('\n')
})

const contactBlock = computed(() => {
  const lines: string[] = []
  if (config.LEGAL_EMAIL)
    lines.push(`${t('preauth.impressum.contact.emailLabel')}: ${config.LEGAL_EMAIL}`)
  if (config.LEGAL_PHONE)
    lines.push(`${t('preauth.impressum.contact.phoneLabel')}: ${config.LEGAL_PHONE}`)
  return lines.join('\n')
})
</script>

<template>
  <LegalPage
    :title="$t('preauth.impressum.title')"
    :subtitle="$t('preauth.impressum.subtitle')"
  >
    <!-- Responsible person -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.impressum.responsible.title') }}</h2>
      <Card>
        <CardContent class="text-muted-foreground whitespace-pre-line">
          {{ responsibleBlock }}
        </CardContent>
      </Card>
    </section>

    <!-- Contact -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.impressum.contact.title') }}</h2>
      <Card>
        <CardContent class="text-muted-foreground whitespace-pre-line">
          {{ contactBlock }}
        </CardContent>
      </Card>
    </section>

    <!-- Disclaimer -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.impressum.disclaimer.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.impressum.disclaimer.content') }}</p>
    </section>

    <!-- Liability for content -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.impressum.liability.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.impressum.liability.content') }}</p>
    </section>

    <!-- Liability for links -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.impressum.links.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.impressum.links.content') }}</p>
    </section>

    <!-- Copyright -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.impressum.copyright.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.impressum.copyright.content') }}</p>
    </section>
  </LegalPage>
</template>
