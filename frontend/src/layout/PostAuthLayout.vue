<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'

import { Sparkles } from '@lucide/vue'
import { useLocalStorage } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import {
  type RouteLocationNormalizedLoadedGeneric,
  RouterView,
  useRoute,
  useRouter,
} from 'vue-router'

import { useAreaStore } from '@/stores/area'
import { useAuthStore } from '@/stores/auth'

import { useChangelogStatus } from '@/composables/useChangelogStatus'
import { useEventColors } from '@/composables/useEventColors'

import { Button } from '@/components/ui/button'
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'

import PostAuthHeader from '@/components/layout/postauth/PostAuthHeader.vue'
import AppSidebar from '@/components/navigation/AppSidebar.vue'
import AreaBottomNav from '@/components/navigation/AreaBottomNav.vue'
import AreaSidebar from '@/components/navigation/AreaSidebar.vue'
import MobileBottomNav from '@/components/navigation/MobileBottomNav.vue'
import ErrorBoundary from '@/components/utils/ErrorBoundary.vue'

import { areaOf } from '@/lib/areas'
import { focusIsLost } from '@/lib/focus'
import { focusHeading } from '@/lib/utils'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
// Whoever folds the menu away for the room keeps it folded on the next visit.
const open = useLocalStorage('wirksam-sidebar-open', true)
const authStore = useAuthStore()

const areaStore = useAreaStore()

/**
 * The three levels share this layout, so moving between them keeps the
 * notification stream, the What's New dialog and the header's measurement
 * running; only the menus change.
 */
const area = computed(() => areaOf(route))
watch(
  () => route.fullPath,
  () => areaStore.remember(route, window.history.state?.position),
  { immediate: true },
)

// The open event's own colours, if its admins picked them. Only in here: the
// event picker and the public pages keep the app's colours. In the event area
// it is the managed event, selected or not; the platform belongs to none.
useEventColors(() => {
  if (area.value === 'platform') return null
  return area.value === 'event' ? areaStore.managedEvent : authStore.selectedEvent
})

/**
 * `meta.fullHeight` routes (the venue map) fill exactly the viewport below the
 * header, the demo banner included, and never scroll the document: the shell
 * gets a fixed height and the page a flex column it can grow into.
 */
const fullHeight = computed(() => route.meta.fullHeight === true)

/**
 * An area's bar has a colour of its own, so its pages keep clear of it. The
 * everyday bar is the page's own ground and leaves enough room by itself.
 */
const contentTop = computed(() => (area.value && !fullHeight.value ? 'pt-4 md:pt-6' : 'pt-0'))

function routeViewKey(r: RouteLocationNormalizedLoadedGeneric): string {
  const key = r.meta.routerViewKey
  if (typeof key === 'function')
    return (key as (r: RouteLocationNormalizedLoadedGeneric) => string)(r)
  if (typeof key === 'string') return key
  return r.fullPath
}

const {
  hasNewVersions,
  newVersionCount,
  latestVersion,
  latestTitle,
  markAsSeen,
  startTracking,
  loadTitles,
} = useChangelogStatus()
const showWhatsNew = ref(false)

onMounted(async () => {
  startTracking()
  if (!hasNewVersions.value) return
  await loadTitles()
  // A tour or the demo's greeting may have marked it as seen meanwhile.
  if (hasNewVersions.value) showWhatsNew.value = true
})

/**
 * Past the menu, for the keyboard. Focus moves by hand: a `#main-content` in
 * the address would be a navigation, and that remounts the page.
 */
const main = useTemplateRef<HTMLElement>('main')
function skipToContent() {
  main.value?.focus()
}

/**
 * A link into or out of an area disappears together with its menu and takes the
 * focus with it, and so does a page of one event's area when another event's
 * opens. Put it on the new page's heading, which also says where one is now.
 * After a frame: the browser lets go of a removed control only then.
 */
watch([area, () => areaStore.managedEventId], async () => {
  await nextTick()
  await new Promise((resolve) => requestAnimationFrame(resolve))
  if (!focusIsLost()) return
  const heading = main.value?.querySelector<HTMLElement>('[data-testid="page-heading"]')
  if (heading) focusHeading(heading)
  else main.value?.focus({ preventScroll: true })
})

function dismissWhatsNew() {
  showWhatsNew.value = false
  markAsSeen()
}

function goToChangelog() {
  showWhatsNew.value = false
  // markAsSeen is called in ChangelogView onMounted
  router.push({ name: 'changelog' })
}
</script>

<template>
  <SidebarProvider
    v-model:open="open"
    :class="fullHeight ? 'h-[calc(100dvh-var(--demo-banner-height,0px))] min-h-0' : undefined"
  >
    <a
      href="#main-content"
      data-testid="skip-to-content"
      class="sr-only rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-[calc(var(--demo-banner-height,0px)+0.5rem)] focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-none"
      @click.prevent="skipToContent"
    >
      {{ t('navigation.skipToContent') }}
    </a>
    <AreaSidebar v-if="area" :open="open" />
    <AppSidebar v-else :open="open" />
    <SidebarInset
      class="flex min-w-0 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0"
      :class="fullHeight ? 'min-h-0 overflow-hidden' : undefined"
    >
      <PostAuthHeader />

      <div
        id="main-content"
        ref="main"
        tabindex="-1"
        class="flex-1 px-4 pb-4 outline-none"
        :class="[contentTop, fullHeight && 'flex min-h-0 flex-col']"
        data-testid="main-content"
      >
        <ErrorBoundary>
          <RouterView :key="routeViewKey(route)" />
        </ErrorBoundary>
      </div>
    </SidebarInset>

    <AreaBottomNav v-if="area" />
    <MobileBottomNav v-else />

    <!-- What's New dialog -->
    <ResponsiveDialog
      :open="showWhatsNew"
      @update:open="
        (v: boolean) => {
          if (!v) dismissWhatsNew()
        }
      "
    >
      <ResponsiveDialogContent dialog-class="sm:max-w-md" data-testid="dialog-whats-new">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle class="flex items-center gap-2">
            <Sparkles class="size-5" />
            <template v-if="newVersionCount === 1">
              {{ t('changelog.whatsNew.titleSingle', { version: `v${latestVersion}` }) }}
            </template>
            <template v-else>
              {{ t('changelog.whatsNew.titleMultiple', { count: newVersionCount }) }}
            </template>
          </ResponsiveDialogTitle>
          <ResponsiveDialogDescription>
            <template v-if="newVersionCount === 1 && latestTitle">
              {{ latestTitle }}
            </template>
            <template v-else>
              {{ t('changelog.whatsNew.description') }}
            </template>
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <ResponsiveDialogFooter layout="row" class="justify-end">
          <Button variant="ghost" data-testid="btn-dismiss-whats-new" @click="dismissWhatsNew">
            {{ t('changelog.whatsNew.dismiss') }}
          </Button>
          <Button @click="goToChangelog">
            {{ t('changelog.whatsNew.showMe') }}
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  </SidebarProvider>
</template>
