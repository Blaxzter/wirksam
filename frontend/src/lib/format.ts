import i18n from '@/locales/i18n'

/** Older importers take `initials` from here; it lives in `@/lib/utils`. */
export { initials } from '@/lib/utils'

/**
 * "Dec 21, 2026" / "21.12.2026": the month is a word in English, because
 * "3/4/2026" is March to some readers and April to others.
 */
export function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString(i18n.global.locale.value, { dateStyle: 'medium' })
}

/**
 * A time of day as people type it, as "HH:MM", or null when it is none:
 * 9, 9:00, 0900, 9.30, "9 Uhr" and "9pm" are all understood. 24:00 is midnight.
 */
export function parseTimeInput(text: string): string | null {
  const match =
    /^(\d{1,2})(?:\s*[:.h]\s*(\d{2}))?\s*(?:uhr|h)?\s*(?:([ap])\.?m\.?)?$/i.exec(text.trim()) ??
    /^(\d{1,2})(\d{2})$/.exec(text.trim())
  if (!match) return null
  const [, h, m = '00', half] = match
  let hours = Number(h)
  if (half) {
    if (hours < 1 || hours > 12) return null
    hours = (hours % 12) + (half.toLowerCase() === 'p' ? 12 : 0)
  } else if (hours === 24 && m === '00') {
    hours = 0
  }
  if (hours > 23 || Number(m) > 59) return null
  return `${String(hours).padStart(2, '0')}:${m}`
}

/**
 * Minutes as decimal hours in the active locale: 450 → "7.5" / "7,5".
 *
 * Decimal rather than "7:30" because that is how the hours are summed and
 * exported; two fraction digits keep quarter hours exact.
 */
export function formatHours(minutes: number): string {
  return new Intl.NumberFormat(i18n.global.locale.value, {
    maximumFractionDigits: 2,
  }).format(minutes / 60)
}

/**
 * A `tel:` link for a phone number as people type it, or null when there is
 * nothing to dial. Phone numbers are free text, and a `tel:` URI allows no
 * spaces, slashes or brackets, so only the digits and a leading "+" are kept:
 * "0171 / 123 45 67" → "tel:01711234567". The "(0)" in "+49 (0)171 …" is the
 * national prefix, which must not be dialled after a country code, so it goes
 * too; without a country code a "(0…)" keeps its zero.
 */
export function telHref(phone: string | null | undefined): string | null {
  const raw = (phone ?? '').trim()
  const international = raw.startsWith('+') || raw.startsWith('00')
  const digits = (international ? raw.replace(/\(\s*0\s*\)/g, '') : raw).replace(/\D/g, '')
  if (!digits) return null
  return `tel:${raw.startsWith('+') ? '+' : ''}${digits}`
}

/**
 * First word of a name, skipping a "[DEMO]" style prefix: "Approve Carla",
 * "Good morning, Carla". Falls back to the whole (trimmed) name when there is
 * no word to take.
 */
export function firstName(name: string): string {
  const words = name
    .replace(/^\s*\[[^\]]*\]\s*/, '')
    .trim()
    .split(/\s+/)
  return words[0] || name.trim()
}

/**
 * The first names of the first `limit` people, and how many more there are:
 * a shift tile's "Tomas, Adaeze +2". An address used as a name gives the part
 * before the "@". Someone without a name is not written out but counts in
 * `more`, so the two always add up to everyone.
 */
export function firstNamesPreview(
  names: ReadonlyArray<string | null | undefined>,
  limit: number,
): { shown: string[]; more: number } {
  const shown = names
    .map((n) => (n ?? '').trim())
    .filter(Boolean)
    .slice(0, Math.max(0, limit))
    .map((n) => firstName(n).split('@')[0] || n)
  return { shown, more: names.length - shown.length }
}
