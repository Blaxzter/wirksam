<script setup lang="ts">
import { computed } from 'vue'

import { ChevronDownIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import { isLocalizedRoute, localeParam } from '@/lib/page-head'

interface Props {
  variant?: 'default' | 'ghost' | 'outline'
  size?: 'sm' | 'default' | 'lg'
  showText?: boolean
}

withDefaults(defineProps<Props>(), {
  variant: 'ghost',
  size: 'default',
  showText: true,
})

const { locale } = useI18n()
const authStore = useAuthStore()
const { patch } = useAuthenticatedClient()
const route = useRoute()
const router = useRouter()

const languages = [
  {
    code: 'en',
    flag: 'us',
    nativeName: 'English',
  },
  {
    code: 'de',
    flag: 'de',
    nativeName: 'Deutsch',
  },
]

const currentLanguage = computed(() => {
  return languages.find((lang) => lang.code === locale.value) || languages[0]
})

const changeLanguage = async (languageCode: string) => {
  locale.value = languageCode
  localStorage.setItem('locale', languageCode)

  // A public page has one URL per language, so switching moves to the other
  // one instead of translating this one in place. The preference is stored
  // first: leaving `/de/…` falls back to it.
  if (isLocalizedRoute(route)) {
    void router.replace({
      name: route.name!,
      params: { ...route.params, locale: localeParam(languageCode) },
      query: route.query,
      hash: route.hash,
    })
  }

  // Sync to backend if logged in
  if (authStore.isAuthenticated && authStore.profile) {
    try {
      await patch({
        url: '/users/me',
        body: { preferred_language: languageCode },
      })
      if (authStore.profile) {
        authStore.profile.preferred_language = languageCode
      }
    } catch {
      // Non-critical: local preference is already set
    }
  }
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <!-- With :show-text="false" (the mobile header) the only children are a
           decorative flag span and a chevron, leaving the button with no
           accessible name — axe reports a critical `button-name` violation. -->
      <Button :variant="variant" :size="size" class="gap-2" :aria-label="$t('common.language.switch')">
        <span :class="`fi fi-${currentLanguage.flag}`" class="h-4 w-6 rounded-sm" />
        <span v-if="showText" class="hidden sm:inline">{{ currentLanguage.nativeName }}</span>
        <ChevronDownIcon class="h-3 w-3 opacity-50" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-48">
      <!-- Each language by its own name, which is what its speakers look for. -->
      <DropdownMenuRadioGroup
        :model-value="locale"
        @update:model-value="(code) => changeLanguage(String(code))"
      >
        <DropdownMenuRadioItem
          v-for="language in languages"
          :key="language.code"
          :value="language.code"
          :lang="language.code"
          class="gap-3 py-2"
        >
          <span :class="`fi fi-${language.flag}`" class="h-4 w-6 rounded-sm" />
          <span class="font-medium">{{ language.nativeName }}</span>
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
