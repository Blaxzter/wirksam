<script setup lang="ts">
import { computed, watch } from 'vue'

import { ArrowLeft } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'

import { useAreaNav } from '@/composables/useAreaNav'

import {
  Sidebar,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'

import AreaTitle from '@/components/navigation/AreaTitle.vue'
import NavMain from '@/components/navigation/NavMain.vue'
import type { NavItem } from '@/components/navigation/NavMain.vue'
import NavUser from '@/components/navigation/NavUser.vue'

/**
 * The menu of an admin area. The event's keeps the look of the everyday one
 * and only its head joins the bar across the top; the platform's is dark all
 * the way down.
 */
defineProps<{ open: boolean }>()

const { t } = useI18n()
const route = useRoute()
const { isMobile, setOpenMobile } = useSidebar()
const { area, items, back } = useAreaNav()

const isPlatform = computed(() => area.value === 'platform')

const navItems = computed<NavItem[]>(() =>
  items.value.map((item) => ({
    title: item.routeName,
    titleKey: item.labelKey,
    routeName: item.routeName,
    to: item.to,
    icon: item.icon,
    isActive: item.active,
    badge: item.badge,
    badgeLabel: item.badgeLabel,
  })),
)

// Also on arrival: the everyday sidebar this one replaces may have been open.
watch(
  () => route.fullPath,
  () => {
    if (isMobile.value) setOpenMobile(false)
  },
  { immediate: true },
)
</script>

<template>
  <Sidebar
    collapsible="icon"
    :class="isPlatform ? 'frame-platform dark' : undefined"
    data-testid="area-sidebar"
  >
    <nav
      class="flex min-h-0 flex-1 flex-col"
      :aria-label="isPlatform ? t('areas.platform.menuLabel') : t('areas.event.menuLabel')"
    >
      <!-- As high as the top bar, and over the sidebar's own edge, so the two
           read as one bar. -->
      <SidebarHeader
        class="-mr-px h-16 shrink-0 justify-center border-b border-border bg-background px-4 transition-[height] ease-linear group-data-[collapsible=icon]:h-12 group-data-[collapsible=icon]:px-2"
        :class="isPlatform ? undefined : 'frame-event'"
      >
        <AreaTitle data-testid="area-sidebar-title" />
      </SidebarHeader>

      <!-- Not `SidebarContent`, for the same reasons as in `AppSidebar`. -->
      <div
        data-slot="sidebar-content"
        data-sidebar="content"
        class="flex min-h-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto [scrollbar-width:thin] group-data-[collapsible=icon]:scrollbar-none"
      >
        <SidebarMenu class="px-2 pt-2">
          <SidebarMenuItem>
            <SidebarMenuButton
              :tooltip="back.hint ? `${back.label} · ${back.hint}` : back.label"
              :class="back.hint ? 'h-auto' : undefined"
              as-child
            >
              <RouterLink :to="back.to" data-testid="area-back">
                <ArrowLeft aria-hidden="true" />
                <span>
                  {{ back.label }}
                  <span
                    v-if="back.hint"
                    class="block truncate text-xs text-muted-foreground"
                    data-testid="area-back-hint"
                  >
                    {{ back.hint }}
                  </span>
                </span>
              </RouterLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <NavMain :items="navItems" :open="open" no-label class="shrink-0" />
      </div>

      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
      <SidebarRail title="" :aria-label="t('navigation.sidebar.toggle')" />
    </nav>
  </Sidebar>
</template>
