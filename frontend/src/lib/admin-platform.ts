/**
 * Small shared pieces of the superadmin's platform pages (`/admin`,
 * `/admin/events`, `/admin/activity`).
 */
import type { AdminAuditRead, AdminListAuditData } from '@/client/types.gen'
import { dayGroup } from '@/lib/notifications'
import { parseServerDate } from '@/lib/server-time'

/** The minus sign, not a hyphen: it lines up with the plus in a column of figures. */
const MINUS = '\u2212'

export interface PeriodTrend {
  kind: 'percent'
  /** Rounded to whole percent; negative when it went down. */
  value: number
  /** Signed for display, "+6 %" / "−12 %" in the reader's language. */
  label: string
}

/**
 * How a number changed against the period before. `null` when there was
 * nothing before: a rise from zero has no percentage, and "new" would claim
 * more than the API knows.
 */
export function periodTrend(current: number, previous: number, locale = 'en'): PeriodTrend | null {
  if (previous === 0) return null
  const value = Math.round(((current - previous) / previous) * 100)
  const amount = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(Math.abs(value) / 100)
  const sign = value > 0 ? '+' : value < 0 ? MINUS : ''
  return { kind: 'percent', value, label: `${sign}${amount}` }
}

type Translate = (key: string, named?: Record<string, unknown>) => string

function calendarDaysBetween(earlier: Date, later: Date): number {
  // Counted on midnights, not in 24-hour steps: a day with a clock change is
  // 23 or 25 hours long.
  const a = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate())
  const b = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate())
  return Math.round((b - a) / 86_400_000)
}

/**
 * How long ago something happened, for "Last active" and similar columns:
 * "Just now", "5 min ago", "2h ago" today (the notifications' own words),
 * then "yesterday", "41 days ago", "3 months ago", "2 years ago". Unlike
 * `noticeTime` it never shows a clock time: in a table the age is what
 * matters. `iso` is a naive UTC time from the API; an unreadable one gives ''.
 */
export function timeAgo(iso: string, now: Date, t: Translate, locale: string): string {
  const date = parseServerDate(iso)
  if (!date) return ''
  if (dayGroup(date, now) === 'today') {
    const minutes = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000))
    if (minutes < 1) return t('notifications.timeAgo.justNow')
    if (minutes < 60) return t('notifications.timeAgo.minutes', { n: minutes })
    return t('notifications.timeAgo.hours', { n: Math.floor(minutes / 60) })
  }
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const days = calendarDaysBetween(date, now)
  if (days < 60) return relative.format(-days, 'day')
  if (days < 365) return relative.format(-Math.floor(days / 30), 'month')
  return relative.format(-Math.floor(days / 365), 'year')
}

// ── The admin log ─────────────────────────────────────────────────────────────

/** Every action the admin log knows, in the order the filter lists them. */
export const AUDIT_ACTIONS = [
  'event.owner_assigned',
  'event.deleted',
  'event.featured',
  'event.unfeatured',
  'user.created',
  'user.updated',
  'user.approved',
  'user.rejected',
  'user.suspended',
  'user.reinstated',
  'user.admin_granted',
  'user.admin_revoked',
  'user.content_transferred',
  'user.deleted',
  'list_guest.erased',
  'list_guest.mail_suppression_lifted',
  'personal_data.viewed',
  'reauth.confirmed',
  'reauth.failed',
] as const satisfies readonly NonNullable<NonNullable<AdminListAuditData['query']>['action']>[]

export type AuditAction = (typeof AUDIT_ACTIONS)[number]

export function isAuditAction(value: unknown): value is AuditAction {
  return typeof value === 'string' && (AUDIT_ACTIONS as readonly string[]).includes(value)
}

export type AuditTone = 'destructive' | 'positive' | 'neutral'

const DESTRUCTIVE_ACTIONS: ReadonlySet<string> = new Set([
  'event.owner_assigned',
  'event.deleted',
  'user.suspended',
  'user.deleted',
  'user.admin_granted',
  'user.admin_revoked',
  'user.content_transferred',
  'list_guest.erased',
  'reauth.failed',
])
const POSITIVE_ACTIONS: ReadonlySet<string> = new Set(['user.approved', 'user.reinstated'])

/** The colour of an action's chip: red for what cannot be taken back lightly. */
export function auditActionTone(action: string): AuditTone {
  if (DESTRUCTIVE_ACTIONS.has(action)) return 'destructive'
  if (POSITIVE_ACTIONS.has(action)) return 'positive'
  return 'neutral'
}

/** An action in words; one the frontend does not know yet shows as it is stored. */
export function auditActionLabel(action: string, t: Translate): string {
  return isAuditAction(action) ? t(`adminPlatform.audit.actions.${action}`) : action
}

const VIEW_SCOPES = new Set([
  'user_list',
  'user_profile',
  'owner_candidates',
  'list_guest_search',
  'list_guest_export',
  'reporting_overview',
  'reporting_export',
])

function detail(row: AdminAuditRead, key: string): string | null {
  const value = row.details?.[key]
  return typeof value === 'string' && value ? value : null
}

/** "„Sommerfest“" / "“Summer fair”": a name in the reader's quotation marks. */
export function quoted(name: string, t: Translate): string {
  return t('adminPlatform.common.quoted', { name })
}

/** What a row's target is, without the scope of a view. */
function plainTarget(row: AdminAuditRead, t: Translate): string | null {
  const label = row.target_label
  switch (row.target_type) {
    case 'event': {
      const event = label
        ? t('adminPlatform.audit.target.event', { name: quoted(label, t) })
        : t('adminPlatform.audit.target.someEvent')
      const owner = row.action === 'event.owner_assigned' ? detail(row, 'new_owner_label') : null
      return owner ? t('adminPlatform.audit.target.handedTo', { from: event, to: owner }) : event
    }
    case 'user': {
      const account = label
        ? t('adminPlatform.audit.target.user', { label })
        : t('adminPlatform.audit.target.someUser')
      const to = row.action === 'user.content_transferred' ? detail(row, 'to_label') : null
      return to ? t('adminPlatform.audit.target.handedTo', { from: account, to }) : account
    }
    // A list guest's row never has a label, and none is shown even if one turned up.
    case 'list_guest':
      return t('adminPlatform.audit.target.guest')
    case 'user_list':
      return t('adminPlatform.audit.target.userList')
    case 'report':
      return t('adminPlatform.audit.target.report')
    case 'session':
      return t('adminPlatform.audit.target.session')
    default:
      return null
  }
}

/**
 * The "Concerns" column of the admin log: the event or account by the label
 * the row kept, who it went to for a handover, and for a look at personal
 * data which data it was. A list guest is only ever "a guest".
 */
export function auditTarget(row: AdminAuditRead, t: Translate): string {
  if (row.action === 'personal_data.viewed') {
    const scope = detail(row, 'scope')
    const what =
      scope && VIEW_SCOPES.has(scope) ? t(`adminPlatform.audit.scopes.${scope}`) : null
    // The scope already says "the account list" or "the reports"; only a
    // named target adds anything.
    const named =
      row.target_type === 'event' || row.target_type === 'user' || row.target_type === 'list_guest'
        ? plainTarget(row, t)
        : null
    return [what, named].filter(Boolean).join(' · ') || '–'
  }
  return plainTarget(row, t) ?? '–'
}

/** How a critical action was confirmed: by typing the password, or within its 10 minutes. */
export function auditConfirmation(row: AdminAuditRead): 'password' | 'grace' | null {
  if (!row.confirmed_by_password) return null
  return detail(row, 'reauth') === 'grace' ? 'grace' : 'password'
}

// ── Times on the platform pages ───────────────────────────────────────────────

/** `YYYY-MM-DD` of a date in the reader's own calendar. */
function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * The heading of a day in the platform feed: "Today", "Yesterday", then the
 * weekday and date ("Monday, 14 December"; the year only when it is not this
 * one). `day` is the feed's own `YYYY-MM-DD`.
 */
export function feedDayLabel(day: string, now: Date, t: Translate, locale: string): string {
  if (day === localDay(now)) return t('notifications.groups.today')
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (day === localDay(yesterday)) return t('notifications.groups.yesterday')
  const date = new Date(`${day}T00:00:00`)
  if (Number.isNaN(date.getTime())) return day
  return date.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

/** The clock time of a naive UTC time from the API, in the reader's zone ("14:32"). */
export function clockTime(iso: string, locale: string, hour12?: boolean): string {
  const date = parseServerDate(iso)
  if (!date) return ''
  return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12 })
}

/**
 * The time column of the overview's short feed: the clock time today,
 * "Yesterday", then the short date.
 */
export function feedTime(
  iso: string,
  now: Date,
  t: Translate,
  locale: string,
  hour12?: boolean,
): string {
  const date = parseServerDate(iso)
  if (!date) return ''
  switch (dayGroup(date, now)) {
    case 'today':
      return clockTime(iso, locale, hour12)
    case 'yesterday':
      return t('notifications.groups.yesterday')
    default:
      return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  }
}

/** Date and time of an admin log row ("10.12. 14:51"); the year only when it is not this one. */
export function auditTime(iso: string, now: Date, locale: string, hour12?: boolean): string {
  const date = parseServerDate(iso)
  if (!date) return ''
  return date.toLocaleString(locale, {
    day: '2-digit',
    month: '2-digit',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
    hour12,
  })
}

// ── The events table ──────────────────────────────────────────────────────────

/**
 * An event's dates for a table column, short enough to stay on one line
 * ("28. Nov.–23. Dez.", "Nov 28 – Dec 23"; one day as one date). The year
 * only when either end is not in this one. `start` and `end` are the event's
 * own `YYYY-MM-DD`, read as calendar days, not as times.
 */
export function eventDaySpan(start: string, end: string, now: Date, locale: string): string {
  const from = new Date(`${start}T00:00:00`)
  const to = new Date(`${end || start}T00:00:00`)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return ''
  const thisYear = now.getFullYear()
  const format = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(from.getFullYear() !== thisYear || to.getFullYear() !== thisYear
      ? { year: 'numeric' }
      : {}),
  })
  return to > from ? format.formatRange(from, to) : format.format(from)
}

/** "82 %" / "82%": a share booked in the reader's own way of writing percent. */
export function percentLabel(percent: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(
    percent / 100,
  )
}
