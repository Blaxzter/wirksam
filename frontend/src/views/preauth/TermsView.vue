<script setup lang="ts">
import LegalPage from '@/components/layout/preauth/LegalPage.vue'
</script>

<template>
  <LegalPage
    :title="$t('preauth.terms.title')"
    :subtitle="$t('preauth.terms.lastUpdated')"
  >
    <!-- Scope -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.scope.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.scope.description') }}</p>
    </section>

    <!-- Account -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.account.title') }}</h2>
      <ul class="list-disc pl-6 space-y-1 text-muted-foreground">
        <li>{{ $t('preauth.terms.account.items.registration') }}</li>
        <li>{{ $t('preauth.terms.account.items.accuracy') }}</li>
        <li>{{ $t('preauth.terms.account.items.security') }}</li>
        <li>{{ $t('preauth.terms.account.items.access') }}</li>
      </ul>
    </section>

    <!-- Usage rules -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.usage.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.usage.intro') }}</p>
      <ul class="list-disc pl-6 space-y-1 text-muted-foreground">
        <li>{{ $t('preauth.terms.usage.items.lawful') }}</li>
        <li>{{ $t('preauth.terms.usage.items.respectful') }}</li>
        <li>{{ $t('preauth.terms.usage.items.reliable') }}</li>
        <li>{{ $t('preauth.terms.usage.items.noAbuse') }}</li>
      </ul>
    </section>

    <!-- Bookings -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.bookings.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.bookings.description') }}</p>
    </section>

    <!-- Availability -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.availability.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.availability.description') }}</p>
    </section>

    <!-- Limits and shutdown -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.discontinuation.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.discontinuation.description') }}</p>
    </section>

    <!-- Liability -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.liability.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.liability.description') }}</p>
      <p class="text-muted-foreground">{{ $t('preauth.terms.liability.userContent') }}</p>
    </section>

    <!-- Termination -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.termination.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.termination.description') }}</p>
    </section>

    <!-- Changes -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.changes.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.changes.description') }}</p>
    </section>

    <!-- Governing law -->
    <section class="space-y-3">
      <h2 class="text-xl font-semibold sm:text-2xl">{{ $t('preauth.terms.law.title') }}</h2>
      <p class="text-muted-foreground">{{ $t('preauth.terms.law.description') }}</p>
    </section>
  </LegalPage>
</template>
