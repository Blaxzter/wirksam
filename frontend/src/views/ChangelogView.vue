<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { createReusableTemplate, useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useAdaptiveCarouselHeight } from '@/composables/useAdaptiveCarouselHeight'
import { useChangelogStatus } from '@/composables/useChangelogStatus'
import type { ScreenshotItem } from '@/composables/useScreenshotSource'

import { Badge } from '@/components/ui/badge'
import { Carousel, CarouselContent, CarouselItem } from '@/components/ui/carousel'
import type { UnwrapRefCarouselApi } from '@/components/ui/carousel/interface'

import ScreenshotLightbox from '@/components/landing/ScreenshotLightbox.vue'
import StickyPageBar from '@/components/layout/StickyPageBar.vue'
import ChipNav from '@/components/utils/ChipNav.vue'

import deChangelog from '../changelog/generated/de.json'
// ── Changelog data ──
import enChangelog from '../changelog/generated/en.json'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const { isNewVersion, markAsSeen } = useChangelogStatus()
const isDesktop = useMediaQuery('(min-width: 1280px)')

onMounted(markAsSeen)

// ── Lightbox ──
const pictures = ref<ScreenshotItem[]>([])
const zoomed = ref<number | null>(null)

/** Opens the picture clicked, with the others of its version to step through. */
function onContentClick(e: MouseEvent) {
  const button = (e.target as HTMLElement).closest('.changelog-shot')
  if (!button) return
  const images = [
    ...(e.currentTarget as HTMLElement).querySelectorAll<HTMLImageElement>('.changelog-shot img'),
  ]
  pictures.value = images.map(({ src, alt }) => ({ name: '', src, alt, caption: alt }))
  zoomed.value = images.findIndex((img) => button.contains(img))
}

const generatedEntries: Record<
  string,
  { title: string; version: string; date: string; html: string }[]
> = {
  en: enChangelog,
  de: deChangelog,
}

const rawImages = import.meta.glob('../changelog/images/**/*', {
  eager: true,
  import: 'default',
}) as Record<string, string>

const imagesByLocale: Record<string, Record<string, string>> = {}
for (const [path, url] of Object.entries(rawImages)) {
  const parts = path.split('/')
  const filename = parts.pop()!
  const loc = parts.pop()!
  if (!imagesByLocale[loc]) imagesByLocale[loc] = {}
  imagesByLocale[loc][filename] = url
}

function resolveImagePaths(html: string, loc: string): string {
  const localeImages = imagesByLocale[loc] ?? {}
  const fallbackImages = imagesByLocale.de ?? {}
  // Each picture sits in a button that opens it, so it can be reached by keyboard.
  // `alt` is already escaped for an attribute.
  return html.replace(/<img\s+src="\.\/images\/([^"]+)"\s+alt="([^"]*)"\s*\/?>/g, (_, filename, alt) => {
    const resolved = localeImages[filename] ?? fallbackImages[filename]
    const src = resolved ?? `./images/${filename}`
    const label = t('preauth.landing.lightbox.open', { title: alt })
    return `<button type="button" class="changelog-shot" aria-label="${label}"><img src="${src}" alt="${alt}" loading="lazy"></button>`
  })
}

interface ChangelogEntry {
  title: string
  version: string
  date: Date
  html: string
}

const [DefineEntryContent, EntryContent] = createReusableTemplate<{ entry: ChangelogEntry }>()

const entries = computed<ChangelogEntry[]>(() => {
  const localized = generatedEntries[locale.value] ?? []
  const fallback = generatedEntries.en ?? []

  const byVersion = new Map<
    string,
    { title: string; version: string; date: string; html: string }
  >()
  for (const entry of fallback) byVersion.set(entry.version, entry)
  for (const entry of localized) byVersion.set(entry.version, entry)

  return Array.from(byVersion.values())
    .map((e) => ({
      title: e.title,
      version: e.version,
      date: new Date(e.date),
      html: resolveImagePaths(e.html, locale.value),
    }))
    .sort((a, b) => b.date.getTime() - a.date.getTime())
})

function formatDateLong(date: Date): string {
  return date.toLocaleString(locale.value, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// ── Chip items for mobile ──
const chipItems = computed(() =>
  entries.value.map((e, i) => ({
    label: i === 0 ? `v${e.version} (${t('changelog.latest')})` : `v${e.version}`,
  })),
)

// ── Route-synced state ──
function versionToIndex(version: string | undefined): number {
  if (!version) return 0
  const idx = entries.value.findIndex((e) => e.version === version)
  return idx !== -1 ? idx : 0
}

const activeIndex = computed({
  get: () => versionToIndex(route.params.version as string | undefined),
  set: (index: number) => {
    const version = entries.value[index]?.version
    router.replace({ name: route.name!, params: { version: index === 0 ? undefined : version } })
  },
})

const desktopSelected = computed(() => entries.value[activeIndex.value])

// ── Mobile carousel state ──
const mobileSlide = ref(activeIndex.value)
const carouselApi = ref<UnwrapRefCarouselApi>()
useAdaptiveCarouselHeight(carouselApi)

function onCarouselInit(api: UnwrapRefCarouselApi) {
  carouselApi.value = api
  // The page can open on an older version (its address names one), while the
  // carousel always starts on the first slide.
  api?.scrollTo(mobileSlide.value, true)
  api?.on('select', () => {
    const index = api!.selectedScrollSnap()
    mobileSlide.value = index
    if (index !== activeIndex.value) {
      activeIndex.value = index
    }
  })
}

// Sync chip taps → carousel + route
watch(mobileSlide, (index) => {
  carouselApi.value?.scrollTo(index)
  if (index !== activeIndex.value) {
    activeIndex.value = index
  }
})

// Sync route changes → mobile carousel
watch(activeIndex, (index) => {
  if (index !== mobileSlide.value) {
    mobileSlide.value = index
  }
})
</script>

<template>
  <!-- Define entry content once, reuse in both mobile and desktop layouts -->
  <DefineEntryContent v-slot="{ entry }">
    <div>
      <div class="space-y-1 mb-4">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-xl font-semibold">{{ entry.title }}</h2>
          <Badge
            v-if="entry.version === entries[0]?.version"
            variant="default"
            class="text-[10px]"
          >
            {{ t('changelog.latest') }}
          </Badge>
        </div>
        <div class="flex items-center gap-2 text-sm text-muted-foreground">
          <span>v{{ entry.version }}</span>
          <span>&middot;</span>
          <time>{{ formatDateLong(entry.date) }}</time>
        </div>
      </div>
      <div class="changelog-content" v-html="entry.html" @click="onContentClick" />
    </div>
  </DefineEntryContent>

  <div :class="{ 'grid grid-cols-[1fr_48rem_1fr] gap-y-8': isDesktop }">
    <!-- Header -->
    <div :class="isDesktop ? 'col-start-2 pb-2' : 'mx-auto max-w-3xl pb-2'">
      <h1 data-testid="page-heading" class="text-2xl sm:text-3xl font-bold">{{ t('changelog.title') }}</h1>
      <p class="text-muted-foreground mt-2">{{ t('changelog.subtitle') }}</p>
    </div>

    <!-- ==================== MOBILE / TABLET (<xl) ==================== -->
    <div v-if="!isDesktop">
      <!-- Pinned under the top bar: a section can run long, and the pills are
           the only way to the next one besides swiping. -->
      <StickyPageBar class="mb-4">
        <ChipNav v-model="mobileSlide" :items="chipItems" />
      </StickyPageBar>

      <div class="mx-auto max-w-3xl">
        <Carousel class="w-full" @init-api="onCarouselInit" :opts="{ watchDrag: true }">
          <CarouselContent class="items-start">
            <!-- The other versions wait out of sight: their links and pictures are
                 no tab stops until they are on. -->
            <CarouselItem
              v-for="(entry, index) in entries"
              :key="entry.version"
              :inert="index !== mobileSlide"
              class="basis-full"
            >
              <EntryContent :entry="entry" />
            </CarouselItem>
          </CarouselContent>
        </Carousel>
      </div>
    </div>

    <!-- ==================== DESKTOP (xl+) ==================== -->
    <template v-if="isDesktop">
      <!-- Nav in left gutter -->
      <div class="row-start-2 flex justify-end pr-8">
        <nav
          class="w-44 sticky top-[calc(var(--demo-banner-height,0px)+var(--app-header-height,4rem)+2rem)] self-start"
          data-testid="changelog-nav"
        >
          <div class="rounded-lg border p-2 space-y-0.5">
            <button
              v-for="(entry, index) in entries"
              :key="entry.version"
              class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors"
              :class="
                activeIndex === index
                  ? 'bg-accent text-accent-foreground font-medium'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
              "
              @click="activeIndex = index"
            >
              <span
                class="size-1.5 shrink-0 rounded-full"
                :class="index === 0 ? 'bg-primary' : 'bg-border'"
              />
              <span class="truncate flex-1">v{{ entry.version }}</span>
              <span
                v-if="isNewVersion(entry.version)"
                class="size-1.5 shrink-0 rounded-full bg-primary"
              />
            </button>
          </div>
        </nav>
      </div>

      <!-- Content -->
      <div v-if="desktopSelected" class="row-start-2">
        <EntryContent :entry="desktopSelected" />
      </div>

      <!-- Right spacer for symmetry -->
      <div class="row-start-2" aria-hidden="true" />
    </template>

    <!-- Image lightbox -->
    <ScreenshotLightbox v-model:index="zoomed" :items="pictures" />
  </div>
</template>

<style scoped>
.changelog-content :deep(h2) {
  font-size: 1.125rem;
  font-weight: 600;
  margin-top: 1.5rem;
  margin-bottom: 0.5rem;
}

.changelog-content :deep(h3) {
  font-size: 1rem;
  font-weight: 600;
  margin-top: 1rem;
  margin-bottom: 0.5rem;
}

.changelog-content :deep(p) {
  color: var(--muted-foreground);
  margin-bottom: 0.75rem;
  line-height: 1.625;
}

.changelog-content :deep(ul) {
  list-style-type: disc;
  padding-left: 1.25rem;
  margin-bottom: 0.75rem;
}

.changelog-content :deep(ul li) {
  color: var(--muted-foreground);
  margin-bottom: 0.25rem;
  line-height: 1.625;
}

.changelog-content :deep(.changelog-shot) {
  display: block;
  margin-top: 1rem;
  margin-bottom: 1rem;
  max-width: 22rem;
  width: 100%;
  border-radius: var(--radius);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  cursor: zoom-in;
  transition: box-shadow 0.2s;
}

.changelog-content :deep(.changelog-shot:hover) {
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14);
}

.changelog-content :deep(.changelog-shot:focus-visible) {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.changelog-content :deep(.changelog-shot img) {
  display: block;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  max-height: 20rem;
  width: 100%;
  object-fit: cover;
  object-position: top;
}

.changelog-content :deep(a) {
  color: var(--primary);
  text-decoration: underline;
}

.changelog-content :deep(code) {
  font-size: 0.875rem;
  background: var(--muted);
  padding: 0.125rem 0.375rem;
  border-radius: var(--radius-sm);
}

.changelog-content :deep(table) {
  width: 100%;
  margin: 1rem 0 1.25rem;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 0.875rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}

.changelog-content :deep(thead) {
  background: var(--muted);
}

.changelog-content :deep(th) {
  text-align: left;
  font-weight: 600;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}

.changelog-content :deep(td) {
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--border);
  color: var(--muted-foreground);
  vertical-align: top;
}

.changelog-content :deep(tbody tr:last-child td) {
  border-bottom: 0;
}

.changelog-content :deep(tbody tr:hover) {
  background: var(--accent);
}

.changelog-content :deep(td:first-child),
.changelog-content :deep(th:first-child) {
  padding-left: 1rem;
}

.changelog-content :deep(td:last-child),
.changelog-content :deep(th:last-child) {
  padding-right: 1rem;
}
</style>
