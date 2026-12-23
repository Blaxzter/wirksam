import { computed, shallowRef } from 'vue'

import { useLocalStorage } from '@vueuse/core'

import i18n from '@/locales/i18n'

import enChangelog from '../changelog/generated/en.json'

const lastSeenVersion = useLocalStorage<string | null>('wirksam-last-seen-changelog', null)

// All versions sorted newest first (use English as source of truth for version list)
const allVersions = enChangelog
  .map((e) => ({ version: e.version, date: e.date, title: e.title }))
  .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())

const latestVersion = allVersions[0]?.version ?? null

/**
 * The German titles by version, once `loadTitles` has fetched them. This module
 * is in the bundle of every page, and the changelog is a long read.
 */
const germanTitles = shallowRef<Record<string, string> | null>(null)

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * What came out since this browser last looked.
 *
 * With nothing stored there is no "last time": somebody here for the first
 * time, or on a new device, has missed nothing, so nothing counts as new until
 * `startTracking` has noted where they came in.
 */
export function useChangelogStatus() {
  const hasNewVersions = computed(() => {
    if (!latestVersion) return false
    if (!lastSeenVersion.value) return false
    return compareVersions(latestVersion, lastSeenVersion.value) > 0
  })

  const newVersionCount = computed(() => {
    if (!lastSeenVersion.value) return 0
    return allVersions.filter((v) => compareVersions(v.version, lastSeenVersion.value!) > 0).length
  })

  function isNewVersion(version: string): boolean {
    if (!lastSeenVersion.value) return false
    return compareVersions(version, lastSeenVersion.value) > 0
  }

  function markAsSeen() {
    if (latestVersion) {
      lastSeenVersion.value = latestVersion
    }
  }

  /** On the first visit, note the current version without a word about it. */
  function startTracking() {
    if (!lastSeenVersion.value) markAsSeen()
  }

  /** The newest release's headline in the language on screen, null until it is loaded. */
  const latestTitle = computed(() => {
    if (!latestVersion) return null
    const english = allVersions[0].title
    if (i18n.global.locale.value !== 'de') return english
    return germanTitles.value ? (germanTitles.value[latestVersion] ?? english) : null
  })

  /** Fetch what `latestTitle` needs, before showing it. */
  async function loadTitles() {
    if (i18n.global.locale.value !== 'de' || germanTitles.value) return
    try {
      const { default: entries } = await import('../changelog/generated/de.json')
      germanTitles.value = Object.fromEntries(entries.map((e) => [e.version, e.title]))
    } catch {
      // The dialog falls back to its general line.
    }
  }

  return {
    hasNewVersions,
    newVersionCount,
    isNewVersion,
    markAsSeen,
    startTracking,
    loadTitles,
    latestVersion,
    latestTitle,
  }
}
