<script setup lang="ts">
/**
 * An address that leads nowhere. `GuestLayout` around it names the app and has
 * the language switch.
 */
import { RouterLink } from 'vue-router'

import { Button } from '@/components/ui/button'
</script>

<template>
  <div class="py-16 text-center sm:py-24">
    <h1 data-testid="page-heading" class="text-6xl font-bold">
      {{ $t('common.errors.notFound.title') }}
    </h1>
    <p class="mt-4 text-xl">{{ $t('common.errors.notFound.subtitle') }}</p>
    <p class="mt-2 text-muted-foreground">{{ $t('common.errors.notFound.description') }}</p>
    <Button as-child class="mt-6">
      <RouterLink data-testid="btn-go-home" to="/">
        {{ $t('common.errors.notFound.goHome') }}
      </RouterLink>
    </Button>
  </div>
</template>
