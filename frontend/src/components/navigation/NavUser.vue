<script setup lang="ts">
import { computed } from 'vue'

import {
  ArrowLeft,
  ArrowLeftRight,
  BadgeCheck,
  Bell,
  ChevronsUpDown,
  Globe,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
} from '@lucide/vue'
import { useColorMode } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import { useAdminBadgeStore } from '@/stores/adminBadge'
import { useAuthStore } from '@/stores/auth'

import { useAdminBadgeAutoRefresh } from '@/composables/useAdminBadgeAutoRefresh'
import { useAreaNav } from '@/composables/useAreaNav'
import { useAvatarUrl } from '@/composables/useAvatarUrl'
import { useMenuAction } from '@/composables/useMenuAction'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'

import InstallAppMenuItem from '@/components/navigation/InstallAppMenuItem.vue'
import LegalMenuLinks from '@/components/navigation/LegalMenuLinks.vue'

import { initials } from '@/lib/utils'

const { isMobile } = useSidebar()
const authStore = useAuthStore()
const adminBadge = useAdminBadgeStore()
const { area, back } = useAreaNav()
const mode = useColorMode()
const { t } = useI18n()

// Identity comes from the auth store (backed by our own session)
const user = computed(() => authStore.user)
const isAuthenticated = computed(() => authStore.isAuthenticated)

// Create display name - fallback hierarchy
const displayName = computed(
  () => user.value?.name || user.value?.nickname || user.value?.email || 'User',
)

// Create display email
const displayEmail = computed(() => user.value?.email || '')

// Avatar lives on our profile (UserProfile) rather than on the identity object.
const avatarUrl = useAvatarUrl(() => authStore.profile)

/** "Install app" may answer in a dialog (`InstallAppMenuItem`). */
const menu = useMenuAction()

const avatarInitials = computed(() => initials(user.value?.name || user.value?.email))

/**
 * Registrations waiting for the superadmin. Not inside the platform area: its
 * own menu has the number there, on the page where they are decided.
 */
const pendingRegistrations = computed(() =>
  authStore.isAdmin && area.value !== 'platform' ? adminBadge.pending : 0,
)
const pendingLabel = computed(() =>
  t('adminPlatform.nav.pending', { count: pendingRegistrations.value }, pendingRegistrations.value),
)

useAdminBadgeAutoRefresh()
</script>

<template>
  <SidebarMenu v-if="isAuthenticated">
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <SidebarMenuButton
            size="lg"
            class="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            data-testid="nav-user-menu"
          >
            <span class="relative shrink-0">
              <Avatar class="h-8 w-8 rounded-lg">
                <AvatarImage v-if="avatarUrl" :src="avatarUrl" :alt="displayName" />
                <AvatarFallback class="rounded-lg">
                  {{ avatarInitials }}
                </AvatarFallback>
              </Avatar>
              <span
                v-if="pendingRegistrations > 0"
                class="absolute top-0 right-0 size-2.5 rounded-full bg-red-700 ring-2 ring-sidebar"
                data-testid="platform-pending-dot"
              >
                <span class="sr-only">{{ pendingLabel }}</span>
              </span>
            </span>
            <div class="grid flex-1 text-left text-sm leading-tight">
              <span class="truncate font-medium">{{ displayName }}</span>
              <span v-if="displayEmail" class="truncate text-xs">{{ displayEmail }}</span>
            </div>
            <ChevronsUpDown class="ml-auto size-4" />
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          class="w-[--reka-dropdown-menu-trigger-width] min-w-56 rounded-lg"
          :side="isMobile ? 'bottom' : 'right'"
          align="end"
          :side-offset="4"
          @close-auto-focus="menu.onCloseAutoFocus"
        >
          <DropdownMenuLabel class="p-0 font-normal">
            <div class="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
              <Avatar class="h-8 w-8 rounded-lg">
                <AvatarImage v-if="avatarUrl" :src="avatarUrl" :alt="displayName" />
                <AvatarFallback class="rounded-lg">
                  {{ avatarInitials }}
                </AvatarFallback>
              </Avatar>
              <div class="grid flex-1 text-left text-sm leading-tight">
                <span class="truncate font-semibold">{{ displayName }}</span>
                <span v-if="displayEmail" class="truncate text-xs">{{ displayEmail }}</span>
              </div>
            </div>
          </DropdownMenuLabel>

          <DropdownMenuSeparator />
          <template v-if="authStore.isAdmin">
            <DropdownMenuGroup>
              <DropdownMenuItem v-if="area === 'platform'" as-child>
                <RouterLink :to="back.to" data-testid="nav-user-area-back">
                  <ArrowLeft />
                  {{ back.label }}
                </RouterLink>
              </DropdownMenuItem>
              <DropdownMenuItem v-else as-child>
                <RouterLink :to="{ name: 'admin-overview' }" data-testid="nav-user-platform">
                  <ShieldCheck />
                  {{ $t('areas.platform.manage') }}
                  <span
                    v-if="pendingRegistrations > 0"
                    class="ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-red-700 px-1 text-[10px] font-bold text-white"
                  >
                    <span aria-hidden="true">
                      {{ pendingRegistrations > 99 ? '99+' : pendingRegistrations }}
                    </span>
                    <span class="sr-only">{{ pendingLabel }}</span>
                  </span>
                </RouterLink>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </template>
          <DropdownMenuGroup>
            <DropdownMenuItem @click="mode = mode === 'dark' ? 'light' : 'dark'">
              <Sun v-if="mode === 'dark'" />
              <Moon v-else />
              {{
                mode === 'dark'
                  ? $t('navigation.user.actions.switchToLight')
                  : $t('navigation.user.actions.switchToDark')
              }}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <!-- As in the phone's "More" sheet. Not in a demo, whose guest has
                 one event and no way back from the picker, and not in an admin
                 area, which is about the event in its address. -->
            <DropdownMenuItem v-if="!area && !authStore.profile?.is_sandbox" as-child>
              <RouterLink
                :to="{ name: 'select-event', query: { mode: 'switch' } }"
                data-testid="nav-user-change-event"
              >
                <ArrowLeftRight />
                {{ $t('duties.selectEvent.changeEvent') }}
              </RouterLink>
            </DropdownMenuItem>
            <DropdownMenuItem as-child>
              <RouterLink :to="{ name: 'settings' }" data-testid="nav-user-settings">
                <BadgeCheck />
                {{ $t('navigation.user.actions.account') }}
              </RouterLink>
            </DropdownMenuItem>
            <DropdownMenuItem as-child>
              <RouterLink
                :to="{ name: 'notification-preferences' }"
                data-testid="nav-user-notifications"
              >
                <Bell />
                {{ $t('navigation.user.actions.notifications') }}
              </RouterLink>
            </DropdownMenuItem>
            <InstallAppMenuItem />
            <DropdownMenuItem as-child>
              <RouterLink :to="{ name: 'landing' }">
                <Globe />
                {{ $t('navigation.user.actions.landingPage') }}
              </RouterLink>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="nav-user-logout" @click="authStore.logout">
            <LogOut />
            {{ $t('navigation.user.actions.logout') }}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <LegalMenuLinks />
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  </SidebarMenu>
  <div v-else>
    <p>{{ $t('navigation.user.loginPrompt') }}</p>
  </div>
</template>
