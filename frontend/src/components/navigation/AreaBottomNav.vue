<script setup lang="ts">
import { computed, ref } from 'vue'

import { Menu } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { type AreaNavItem, useAreaNav } from '@/composables/useAreaNav'

import BottomNavTab from '@/components/navigation/BottomNavTab.vue'
import MoreSheet from '@/components/navigation/MoreSheet.vue'

/**
 * The phone's bottom bar inside an admin area. Four pages have a place of
 * their own, which is all the platform has; what an event has beyond them is
 * behind "More", as in the everyday bar.
 */
const { t } = useI18n()
const { area, items } = useAreaNav()

const isPlatform = computed(() => area.value === 'platform')

const TABS = 4
const tabs = computed(() => items.value.slice(0, TABS))
const rest = computed(() => items.value.slice(TABS))

const moreOpen = ref(false)
const moreLit = computed(() => moreOpen.value || rest.value.some((item) => item.active))

const label = (item: AreaNavItem) => t(item.shortLabelKey ?? item.labelKey)
function badgeText({ badge }: AreaNavItem) {
  if (!badge) return undefined
  return badge > 99 ? '99+' : String(badge)
}
</script>

<template>
  <nav
    v-if="items.length > 0"
    data-testid="area-bottom-nav"
    class="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    :class="isPlatform ? 'frame-platform dark' : undefined"
    :aria-label="isPlatform ? t('areas.platform.menuLabel') : t('areas.event.menuLabel')"
  >
    <BottomNavTab
      v-for="item in tabs"
      :key="item.routeName"
      :to="item.to"
      :label="label(item)"
      :icon="item.icon"
      :active="item.active"
      :badge="badgeText(item)"
      :badge-label="item.badgeLabel"
      :data-testid="`area-nav-${item.routeName}`"
    />
    <BottomNavTab
      v-if="rest.length > 0"
      :label="t('navigation.mobileBottomNav.more')"
      :icon="Menu"
      :active="moreLit"
      :aria-expanded="moreOpen"
      data-testid="area-nav-more"
      @click="moreOpen = true"
    />
  </nav>

  <MoreSheet
    v-if="rest.length > 0"
    v-model:open="moreOpen"
    :title="t('navigation.mobileBottomNav.more')"
    :description="t('areas.event.moreDescription')"
    :groups="[rest]"
  />
</template>
