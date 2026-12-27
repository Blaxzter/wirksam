<script setup lang="ts">
import { type Component, watch } from 'vue'

import { useI18n } from 'vue-i18n'
import { type RouteLocationRaw, RouterLink, useRoute } from 'vue-router'

import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'

/** What the phone's bottom bar has no place for, in groups. */
export interface MoreItem {
  routeName: string
  /** Where the row leads, when that takes more than `routeName`. */
  to?: RouteLocationRaw
  labelKey: string
  icon: Component
  /** A count to draw on the row, like the Notifications badge. */
  badge?: number
  /** What a screen reader hears for the count; requests to decide, unless said otherwise. */
  badgeLabel?: string
  /** Something new to read behind it. */
  dot?: boolean
}

defineProps<{
  title: string
  /** For screen readers only. */
  description: string
  groups: MoreItem[][]
}>()

const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const route = useRoute()

// The entries are real links, so the tap itself navigates; the sheet closes on
// that tap and, as a backstop, whenever the route changes underneath it.
watch(
  () => route.fullPath,
  () => {
    open.value = false
  },
)
</script>

<template>
  <Drawer v-model:open="open">
    <DrawerContent data-testid="mobile-more-sheet">
      <DrawerHeader class="px-4 pt-1 text-left">
        <DrawerTitle>{{ title }}</DrawerTitle>
        <DrawerDescription class="sr-only">{{ description }}</DrawerDescription>
      </DrawerHeader>
      <!--
        `focus-visible`, not `focus`: the sheet moves focus to its first link
        when it opens, and a plain `focus:` background made that link look
        like the current page every time the sheet was opened by touch. From
        the keyboard the highlight still follows focus.
      -->
      <div class="overflow-y-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <ul
          v-for="(group, index) in groups"
          :key="index"
          :class="index > 0 ? 'mt-1 border-t pt-1' : ''"
        >
          <li v-for="item in group" :key="item.routeName">
            <RouterLink
              :to="item.to ?? { name: item.routeName }"
              class="flex w-full items-center gap-3 rounded-md px-3 py-3 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
              :class="route.name === item.routeName ? 'bg-accent/50 font-medium' : ''"
              :aria-current="route.name === item.routeName ? 'page' : undefined"
              :data-testid="`mobile-more-${item.routeName}`"
              @click="open = false"
            >
              <component :is="item.icon" class="size-5 shrink-0 text-muted-foreground" />
              <span class="flex-1">{{ t(item.labelKey) }}</span>
              <span
                v-if="item.badge"
                class="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-700 px-1.5 text-[11px] font-bold text-white"
                :data-testid="`mobile-more-badge-${item.routeName}`"
              >
                <span aria-hidden="true">{{ item.badge > 99 ? '99+' : item.badge }}</span>
                <span class="sr-only">
                  {{ item.badgeLabel ?? t('teams.nav.waiting', { count: item.badge }, item.badge) }}
                </span>
              </span>
              <span v-else-if="item.dot" class="size-2 rounded-full bg-primary" />
            </RouterLink>
          </li>
        </ul>
      </div>
    </DrawerContent>
  </Drawer>
</template>
