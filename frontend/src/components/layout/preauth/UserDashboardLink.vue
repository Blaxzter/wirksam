<script setup lang="ts">
import { UserIcon } from '@lucide/vue'

import { useAuthStore } from '@/stores/auth'

import { useAvatarUrl } from '@/composables/useAvatarUrl'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'

const authStore = useAuthStore()
const avatarUrl = useAvatarUrl(() => authStore.profile)
</script>

<template>
  <RouterLink
    :to="{ name: 'home' }"
    class="flex items-center gap-3 rounded p-1 hover:bg-muted"
  >
    <Avatar class="size-8">
      <AvatarImage
        v-if="avatarUrl"
        :src="avatarUrl"
        :alt="authStore.user?.name || authStore.user?.email || ''"
      />
      <AvatarFallback>
        <UserIcon class="size-4" />
      </AvatarFallback>
    </Avatar>

    <!-- Avatar-only on small screens: the pre-auth header now carries the
         language, theme and sign-in controls inline at every width, and the
         name plus caption is more than the remaining room allows. -->
    <span class="flex flex-col text-left max-sm:sr-only">
      <span class="text-sm font-medium">{{ authStore.user?.name || authStore.user?.email }}</span>
      <span class="text-xs text-muted-foreground">
        {{ $t('preauth.layout.navigation.goToDashboard') }}
      </span>
    </span>
  </RouterLink>
</template>
