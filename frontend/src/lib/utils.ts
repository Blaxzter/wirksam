import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Converts numbered translation keys to an array of translated strings.
 * Useful for handling i18n lists that are stored as numbered object keys.
 *
 * @param translationFn - The translation function from vue-i18n (usually `t`)
 * @param baseKey - The base translation key (e.g., 'preauth.landing.hero.board.days')
 * @returns Array of translated strings
 *
 * @example
 * // Given translations like:
 * // "items": { "0": "Vue.js", "1": "TypeScript", "2": "Tailwind" }
 * const items = getTranslationList(t, 'preauth.landing.hero.board.days')
 * // Returns: ["Set up an event yourself …", "Invite your team by email …", …]
 */
export function getTranslationList(
  translationFn: (key: string) => string,
  baseKey: string,
): string[] {
  const items: string[] = []
  let index = 0

  while (true) {
    const key = `${baseKey}.${index}`
    const item = translationFn(key)

    // If translation doesn't exist, t() returns the key itself
    if (item === key) break

    items.push(item)
    index++
  }

  return items
}

/**
 * Two letters for an avatar without a picture: the first letters of the first
 * and last name ("Lena Hartmann" is "LH"), of the parts of an address, or the
 * first two of a single name. A "[DEMO]" style prefix is skipped. The one place
 * that makes them, so a person looks the same on every page; `fallback` stands
 * in for nobody at all.
 */
export function initials(name: string | null | undefined, fallback = '?'): string {
  const words = (name ?? '')
    .trim()
    .replace(/^\[[^\]]*\]\s*/, '')
    .split(/[\s@.]+/)
    .filter(Boolean)
  if (words.length === 0) return fallback
  const first = words[0]!.charAt(0)
  const second = words.length > 1 ? words[1]!.charAt(0) : words[0]!.charAt(1)
  return (first + second).toUpperCase()
}

/**
 * Moves focus to a heading (or any block) that cannot take it by itself, for
 * when the control that had focus is gone: a finished step, a deleted row. The
 * page keeps its scroll position. No ring: nobody tabbed here.
 */
export function focusHeading(target: HTMLElement | null | undefined): void {
  if (!target) return
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  target.style.outline = 'none'
  target.focus({ preventScroll: true })
}
