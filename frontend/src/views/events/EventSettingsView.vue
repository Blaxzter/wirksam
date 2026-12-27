<script setup lang="ts">
/**
 * The members' page of an event: what it is, and who else is in it. Whoever
 * runs the event has its admin area instead; the router sends them there before
 * this page opens (`areaRedirect` in `lib/areas.ts`).
 */
import {
  type Component,
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'

import { Info, Users } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import { useAuthStore } from '@/stores/auth'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import Button from '@/components/ui/button/Button.vue'

import EventDetailsSummary from '@/components/events/EventDetailsSummary.vue'
import EventLogo from '@/components/events/EventLogo.vue'
import EventMembers from '@/components/events/EventMembers.vue'
import StickyPageBar from '@/components/layout/StickyPageBar.vue'
import LoadError from '@/components/utils/LoadError.vue'
import ScrollRow from '@/components/utils/ScrollRow.vue'

import type { EventMemberRead, EventRead } from '@/client/types.gen'
import { type NormalizedApiError, normalizeApiError } from '@/lib/api-errors'
import { manageRoute } from '@/lib/areas'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const { get } = useAuthenticatedClient()

const targetEventId = computed<string | null>(() => {
  const p = route.params.eventId
  if (typeof p === 'string' && p) return p
  return authStore.selectedEventId ?? null
})

type Tab = 'details' | 'people'
const activeTab = ref<Tab>('details')

function readTabFromQuery() {
  // The route also changes on the way out; another page's `?tab=` is not ours.
  if (route.name !== 'event-settings') return
  const qTab = route.query.tab
  // "managers" is the old name for this tab; keep old links working. The other
  // old tabs are pages of the admin area now and show the details here.
  activeTab.value = qTab === 'people' || qTab === 'managers' ? 'people' : 'details'
}
readTabFromQuery()
watch(() => route.query.tab, readTabFromQuery)

function setTab(tab: Tab) {
  activeTab.value = tab
  router.replace({
    query: {
      ...route.query,
      tab: tab === 'details' ? undefined : tab,
    },
  })
}

const event = ref<EventRead | null>(null)
const members = ref<EventMemberRead[]>([])
const loading = ref(false)
const loadError = ref<NormalizedApiError | null>(null)
/** No such event, as far as this person may know; 422 is an address that is no id at all. */
const missing = computed(
  () => !targetEventId.value || [404, 422].includes(loadError.value?.status ?? 0),
)

/** Anyone in the event can see the roster. The id in the address may be in capitals. */
const isMember = computed(() => authStore.isEventMember(event.value?.id ?? targetEventId.value))

const tabs = computed(() => {
  const list: { key: Tab; label: string; icon: Component }[] = [
    { key: 'details', label: t('duties.events.detail.nav.details'), icon: Info },
  ]
  if (isMember.value)
    list.push({ key: 'people', label: t('duties.events.detail.nav.people'), icon: Users })
  return list
})

// On a narrow phone with large text the tab row scrolls sideways: keep the
// chosen tab in view. Again when "People" arrives.
const tabRow = useTemplateRef<InstanceType<typeof ScrollRow>>('tabRow')
watch(
  [activeTab, () => tabs.value.length],
  async ([tab]) => {
    await nextTick()
    tabRow.value?.scroller
      ?.querySelector<HTMLElement>(`[data-testid="tab-${tab}"]`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  },
  { immediate: true },
)

/** The page is on its way out; an answer that comes now must not move anybody. */
let left = false
onBeforeUnmount(() => (left = true))
/**
 * The page outlives a switch to another event (tabs do not remount it), so an
 * answer that arrives after the switch is dropped rather than shown under the
 * new event's name.
 */
const outdated = (id: string) => left || id !== targetEventId.value

async function loadMembers() {
  const id = targetEventId.value
  if (!id) return
  let data: EventMemberRead[] = []
  try {
    data = (await get<{ data: EventMemberRead[] }>({ url: `/events/${id}/members` })).data
  } catch {
    // The section shows its empty state.
  }
  if (!outdated(id)) members.value = data
}

/** After leaving an event the user no longer belongs here — send them home. */
async function handleLeft() {
  await authStore.loadProfile()
  router.push({ name: 'select-event', query: { mode: 'switch' } })
}

/**
 * Somebody who was made an organiser while signed in still has the old role in
 * the store, so the router let them stay here. Asks for it again, and only once
 * the store says the same as the server moves on to the admin area: with the
 * old role the guard there would send them straight back.
 */
async function forwardedAsOrganiser(loaded: EventRead, requested: string): Promise<boolean> {
  if (!loaded.can_manage) return false
  // Not always letter for letter the id in the address, which may be in capitals.
  const { id } = loaded
  if (!authStore.canManageEvent(id)) await authStore.loadProfile().catch(() => null)
  if (outdated(requested)) return true
  if (!authStore.canManageEvent(id)) return false
  await router.replace(manageRoute(id, activeTab.value))
  return true
}

async function loadEvent() {
  const id = targetEventId.value
  if (!id) return
  loading.value = true
  loadError.value = null
  try {
    const { data } = await get<{ data: EventRead }>({ url: `/events/${id}` })
    if (outdated(id) || (await forwardedAsOrganiser(data, id))) return
    event.value = data
    if (isMember.value) await loadMembers()
  } catch (error) {
    if (!outdated(id)) loadError.value = normalizeApiError(error)
  } finally {
    if (!outdated(id)) loading.value = false
  }
}

watch(targetEventId, () => {
  event.value = null
  members.value = []
  loadEvent()
})

onMounted(loadEvent)
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6">
    <div class="space-y-2">
      <h1 data-testid="page-heading" class="text-2xl sm:text-3xl font-bold">
        {{ t('duties.events.detail.title') }}
      </h1>
      <p v-if="event" class="flex items-center gap-2 text-muted-foreground">
        <EventLogo :event="event" size="xs" />
        <span class="min-w-0 truncate">{{ event.name }}</span>
      </p>
    </div>

    <!-- Pinned under the top bar, so switching tabs never means scrolling back
         up a long member list. Scrolls sideways on a narrow screen rather than
         wrapping onto a second row. The rule is an inset shadow on the row
         itself, not a border: a scroll container would clip tabs pulled over a
         border with a negative margin, and on the row it stays above the
         scrollbar. That rule is already the line under a pinned bar, so the
         bar's own hairline stays off. -->
    <StickyPageBar class="mt-0 py-0 data-stuck:shadow-none">
      <nav :aria-label="t('duties.events.detail.nav.label')">
        <ScrollRow
          ref="tabRow"
          content-class="items-center gap-2 shadow-[inset_0_-1px_0_var(--border)]"
        >
          <Button
            v-for="tab in tabs"
            :key="tab.key"
            variant="ghost"
            :class="[
              'shrink-0 rounded-none border-b-2',
              activeTab === tab.key ? 'border-primary text-primary' : 'border-transparent',
            ]"
            :aria-current="activeTab === tab.key ? 'page' : undefined"
            :data-testid="`tab-${tab.key}`"
            @click="setTab(tab.key)"
          >
            <component :is="tab.icon" />
            {{ tab.label }}
          </Button>
        </ScrollRow>
      </nav>
    </StickyPageBar>

    <div v-if="loading" class="py-12 text-center text-muted-foreground">
      {{ t('common.states.loading') }}
    </div>

    <div
      v-else-if="missing"
      class="space-y-4 py-12 text-center"
      data-testid="event-settings-missing"
    >
      <div class="space-y-1">
        <h2 class="text-lg font-semibold">{{ t('duties.events.detail.notFound.title') }}</h2>
        <p class="text-sm text-muted-foreground">{{ t('duties.events.detail.notFound.hint') }}</p>
      </div>
      <Button as-child variant="outline">
        <RouterLink v-if="authStore.isManager" :to="{ name: 'my-events' }">
          {{ t('admin.events.title') }}
        </RouterLink>
        <RouterLink v-else :to="{ name: 'select-event', query: { mode: 'switch' } }">
          {{ t('duties.events.detail.notFound.action') }}
        </RouterLink>
      </Button>
    </div>

    <LoadError v-else-if="loadError" :message="loadError.message" @retry="loadEvent" />

    <div v-else-if="event && targetEventId" class="max-w-4xl">
      <EventDetailsSummary v-if="activeTab === 'details'" :event="event" />
      <EventMembers
        v-else
        :event-id="targetEventId"
        :members="members"
        @updated="loadMembers"
        @left="handleLeft"
      />
    </div>
  </div>
</template>
