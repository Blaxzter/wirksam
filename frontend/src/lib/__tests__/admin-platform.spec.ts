import { afterEach, describe, expect, it } from 'vitest'

import type { AdminAuditRead } from '@/client/types.gen'
import {
  AUDIT_ACTIONS,
  auditActionLabel,
  auditActionTone,
  auditConfirmation,
  auditTarget,
  auditTime,
  clockTime,
  feedDayLabel,
  feedTime,
  isAuditAction,
  percentLabel,
  periodTrend,
  quoted,
  timeAgo,
} from '@/lib/admin-platform'
import i18n from '@/locales/i18n'

const t = (key: string, named?: Record<string, unknown>) =>
  named ? i18n.global.t(key, named) : i18n.global.t(key)

describe('periodTrend', () => {
  it('has no trend when there was nothing before', () => {
    expect(periodTrend(31, 0)).toBeNull()
    expect(periodTrend(0, 0)).toBeNull()
  })

  it('rounds to whole percent and signs a rise with a plus', () => {
    expect(periodTrend(412, 389)).toEqual({ kind: 'percent', value: 6, label: '+6%' })
  })

  it('signs a fall with a real minus sign', () => {
    const trend = periodTrend(88, 100)
    expect(trend?.value).toBe(-12)
    expect(trend?.label).toBe('\u221212%')
  })

  it('leaves no change unsigned, and formats in the reader’s language', () => {
    expect(periodTrend(50, 50)?.label).toBe('0%')
    expect(periodTrend(112, 100, 'de')?.label).toMatch(/^\+12\s%$/)
  })
})

describe('timeAgo', () => {
  const now = new Date(2026, 11, 21, 15, 0, 0)
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
  const daysBack = (days: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12).toISOString()

  it('says minutes and hours on the same day, in the notifications’ words', () => {
    i18n.global.locale.value = 'en'
    expect(timeAgo(ago(20_000), now, t, 'en')).toBe('Just now')
    expect(timeAgo(ago(4 * 60_000), now, t, 'en')).toBe('4 min ago')
    expect(timeAgo(ago(2 * 3_600_000), now, t, 'en')).toBe('2h ago')
  })

  it('counts calendar days after that, then months and years', () => {
    expect(timeAgo(daysBack(1), now, t, 'en')).toBe('yesterday')
    expect(timeAgo(daysBack(41), now, t, 'en')).toBe('41 days ago')
    expect(timeAgo(daysBack(100), now, t, 'en')).toBe('3 months ago')
    expect(timeAgo(daysBack(800), now, t, 'en')).toBe('2 years ago')
  })

  it('speaks German too', () => {
    i18n.global.locale.value = 'de'
    expect(timeAgo(ago(4 * 60_000), now, t, 'de')).toBe('vor 4 Min.')
    expect(timeAgo(daysBack(1), now, t, 'de')).toBe('gestern')
    expect(timeAgo(daysBack(41), now, t, 'de')).toBe('vor 41 Tagen')
    i18n.global.locale.value = 'en'
  })

  it('reads a naive UTC time from the API as UTC', () => {
    const naive = ago(4 * 60_000).replace('Z', '')
    expect(timeAgo(naive, now, t, 'en')).toBe('4 min ago')
  })

  it('gives nothing for an unreadable time', () => {
    expect(timeAgo('not a date', now, t, 'en')).toBe('')
  })
})

function row(over: Partial<AdminAuditRead>): AdminAuditRead {
  return {
    id: 1,
    created_at: '2026-12-10T13:51:00',
    actor_id: 'a',
    actor_label: 'F. A.',
    action: 'event.featured',
    target_type: null,
    target_id: null,
    target_label: null,
    reason: null,
    confirmed_by_password: false,
    details: {},
    ...over,
  }
}

describe('the admin log', () => {
  it('colours what cannot be taken back lightly red, approvals green, the rest plain', () => {
    expect(auditActionTone('event.deleted')).toBe('destructive')
    expect(auditActionTone('reauth.failed')).toBe('destructive')
    expect(auditActionTone('user.approved')).toBe('positive')
    expect(auditActionTone('user.reinstated')).toBe('positive')
    expect(auditActionTone('event.featured')).toBe('neutral')
    expect(auditActionTone('personal_data.viewed')).toBe('neutral')
  })

  it('has words for every action in both languages, and shows an unknown one as stored', () => {
    for (const locale of ['en', 'de'] as const) {
      i18n.global.locale.value = locale
      for (const action of AUDIT_ACTIONS) {
        expect(auditActionLabel(action, t)).not.toContain('adminPlatform.')
      }
    }
    i18n.global.locale.value = 'en'
    expect(auditActionLabel('event.featured', t)).toBe('Featured on the home page')
    expect(auditActionLabel('something.new', t)).toBe('something.new')
    expect(isAuditAction('user.deleted')).toBe(true)
    expect(isAuditAction('nope')).toBe(false)
    expect(isAuditAction(3)).toBe(false)
  })

  it('names an event and, for a new owner, who it went to', () => {
    i18n.global.locale.value = 'de'
    expect(quoted('Sommerfest', t)).toBe('„Sommerfest“')
    expect(
      auditTarget(
        row({
          action: 'event.owner_assigned',
          target_type: 'event',
          target_label: 'Sommerfest Nordstadt',
          details: { new_owner_label: 'K. Nowak' },
        }),
        t,
      ),
    ).toBe('Veranstaltung „Sommerfest Nordstadt“ → K. Nowak')
    i18n.global.locale.value = 'en'
    expect(auditTarget(row({ target_type: 'event', target_label: 'Fair' }), t)).toBe('Event “Fair”')
    expect(auditTarget(row({ target_type: 'event' }), t)).toBe('an event')
  })

  it('names an account by its short label, and a handover by both', () => {
    expect(
      auditTarget(row({ action: 'user.suspended', target_type: 'user', target_label: 'M. W.' }), t),
    ).toBe('Account M. W.')
    expect(
      auditTarget(
        row({
          action: 'user.content_transferred',
          target_type: 'user',
          target_label: 'M. W.',
          details: { to_label: 'K. N.' },
        }),
        t,
      ),
    ).toBe('Account M. W. → K. N.')
    expect(auditTarget(row({ action: 'user.deleted', target_type: 'user' }), t)).toBe('an account')
  })

  it('never shows a label for a list guest, even if one turned up', () => {
    const guest = row({
      action: 'list_guest.erased',
      target_type: 'list_guest',
      target_id: 'g1',
      target_label: 'Anna Gast',
    })
    expect(auditTarget(guest, t)).toBe('a guest')
    const view = row({
      action: 'personal_data.viewed',
      target_type: 'list_guest',
      target_label: 'Anna Gast',
      details: { scope: 'list_guest_export' },
    })
    expect(auditTarget(view, t)).toBe('Guest data export · a guest')
    expect(auditTarget(view, t)).not.toContain('Anna')
  })

  it('says which personal data a superadmin looked at', () => {
    expect(
      auditTarget(
        row({
          action: 'personal_data.viewed',
          target_type: 'user',
          target_label: 'K. Nowak',
          details: { scope: 'user_profile' },
        }),
        t,
      ),
    ).toBe('Profile · Account K. Nowak')
    expect(
      auditTarget(
        row({
          action: 'personal_data.viewed',
          target_type: 'user_list',
          details: { scope: 'user_list' },
        }),
        t,
      ),
    ).toBe('Account list')
    expect(
      auditTarget(
        row({ action: 'personal_data.viewed', target_type: 'report', details: { scope: 'x' } }),
        t,
      ),
    ).toBe('–')
  })

  it('describes the rest plainly', () => {
    expect(auditTarget(row({ action: 'reauth.failed', target_type: 'session' }), t)).toBe(
      'Password confirmation',
    )
    expect(auditTarget(row({ target_type: 'user_list' }), t)).toBe('the account list')
    expect(auditTarget(row({ target_type: 'report' }), t)).toBe('the reports')
    expect(auditTarget(row({ action: 'list_guest.mail_suppression_lifted' }), t)).toBe('–')
  })

  it('tells a typed password from one confirmed in the last 10 minutes', () => {
    expect(auditConfirmation(row({}))).toBeNull()
    expect(auditConfirmation(row({ confirmed_by_password: true }))).toBe('password')
    expect(
      auditConfirmation(row({ confirmed_by_password: true, details: { reauth: 'password' } })),
    ).toBe('password')
    expect(
      auditConfirmation(row({ confirmed_by_password: true, details: { reauth: 'grace' } })),
    ).toBe('grace')
  })

  it('still reads the rows the owner’s routes wrote before they refused a superadmin', () => {
    // Production has these: no reason, no password, `details.via = "event_route"`.
    const legacy = {
      reason: null,
      confirmed_by_password: false,
      target_type: 'event',
      target_label: 'Sommerfest',
    }
    const handedOver = row({
      ...legacy,
      action: 'event.owner_assigned',
      details: { via: 'event_route', new_owner_id: 'u2', new_owner_label: 'T. Ziel' },
    })
    const deleted = row({
      ...legacy,
      action: 'event.deleted',
      details: { via: 'event_route', start_date: '2026-06-10', end_date: '2026-06-14' },
    })
    expect(auditTarget(handedOver, t)).toBe('Event “Sommerfest” → T. Ziel')
    expect(auditTarget(deleted, t)).toBe('Event “Sommerfest”')
    expect(auditConfirmation(handedOver)).toBeNull()
    expect(auditConfirmation(deleted)).toBeNull()
  })
})

describe('times on the platform pages', () => {
  const systemTimeZone = process.env.TZ
  const now = new Date(Date.UTC(2026, 11, 21, 15, 0, 0))

  afterEach(() => {
    // Assigning undefined would store the string "undefined", a zone of its own.
    if (systemTimeZone === undefined) delete process.env.TZ
    else process.env.TZ = systemTimeZone
  })

  it('heads the feed’s days with today, yesterday, then weekday and date', () => {
    process.env.TZ = 'UTC'
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    expect(feedDayLabel(today, now, t, 'en')).toBe('Today')
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
    const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`
    expect(feedDayLabel(yesterday, now, t, 'en')).toBe('Yesterday')
    expect(feedDayLabel('2026-12-14', now, t, 'en')).toBe('Monday, December 14')
    expect(feedDayLabel('2026-12-14', now, t, 'de')).toBe('Montag, 14. Dezember')
    expect(feedDayLabel('2025-12-14', now, t, 'en')).toContain('2025')
    expect(feedDayLabel('garbage', now, t, 'en')).toBe('garbage')
  })

  it('reads the API’s naive UTC times as UTC', () => {
    // A zone away from UTC, or reading the time as local would pass as well.
    process.env.TZ = 'America/New_York'
    expect(clockTime('2026-12-21T14:30:00', 'de')).toBe('09:30')
    expect(clockTime('nope', 'de')).toBe('')
  })

  it('shows the clock today, “Yesterday” the day before, then the date', () => {
    const recent = new Date(now.getTime() - 10 * 60_000).toISOString()
    expect(feedTime(recent, now, t, 'de')).toMatch(/^\d{2}:\d{2}$/)
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12).toISOString()
    expect(feedTime(y, now, t, 'en')).toBe('Yesterday')
    const older = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 9, 12).toISOString()
    expect(feedTime(older, now, t, 'en')).toMatch(/Dec/)
    expect(feedTime('nope', now, t, 'en')).toBe('')
  })

  it('dates an admin log row, with the year only when it is not this one', () => {
    expect(auditTime('2026-12-10T13:51:00', now, 'de')).not.toMatch(/2026/)
    expect(auditTime('2025-12-10T13:51:00', now, 'de')).toMatch(/2025/)
    expect(auditTime('nope', now, 'de')).toBe('')
  })
})

describe('the events table', () => {
  it('writes a share in the reader’s way', () => {
    expect(percentLabel(82, 'de')).toBe('82\u00a0%')
    expect(percentLabel(82, 'en')).toBe('82%')
  })
})
