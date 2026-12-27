import { describe, expect, it } from 'vitest'

import type { EventRead } from '@/client/types.gen'
import { type OverviewInput, manageOverview } from '@/lib/manage-overview'

/** What waits, what is still to set up, and what comes after, per phase of an event. */

const event = (over: Partial<EventRead> = {}) =>
  ({
    id: 'e1',
    status: 'published',
    member_count: 5,
    pending_team_request_count: 0,
    is_expired: false,
    ...over,
  }) as EventRead

/** A running event with everything done and nothing waiting. */
const overview = (over: Partial<OverviewInput> = {}) =>
  manageOverview({
    event: event(),
    taskCount: 3,
    draftCount: 0,
    invitationCount: 0,
    joinRequestCount: 0,
    usesVouchers: false,
    isSelected: true,
    ...over,
  })

describe('what is waiting', () => {
  it('is nothing for a settled event', () => {
    expect(overview()).toEqual({ waiting: [], steps: [], after: [] })
  })

  it('lists only what is above zero, people first', () => {
    const { waiting } = overview({
      event: event({ pending_team_request_count: 1 }),
      joinRequestCount: 2,
      draftCount: 4,
    })
    expect(waiting).toEqual([
      { key: 'requests', count: 2 },
      { key: 'teams', count: 1 },
      { key: 'drafts', count: 4 },
    ])
    expect(overview({ joinRequestCount: 1 }).waiting).toEqual([{ key: 'requests', count: 1 }])
  })

  it('leaves the drafts out where the task list would show another event, or none', () => {
    expect(overview({ draftCount: 4, isSelected: false }).waiting).toEqual([])
    expect(overview({ draftCount: 4, event: event({ is_expired: true }) }).waiting).toEqual([])
  })

  it('still lists requests once the event is over', () => {
    const { waiting } = overview({
      event: event({ is_expired: true, pending_team_request_count: 2 }),
      joinRequestCount: 1,
    })
    expect(waiting.map(({ key }) => key)).toEqual(['requests', 'teams'])
  })

  it('reads a missing count as none', () => {
    expect(overview({ event: event({ pending_team_request_count: undefined }) }).waiting).toEqual(
      [],
    )
  })
})

describe('what is still to set up', () => {
  const fresh = event({ status: 'draft', member_count: 1 })
  const done = (input: Partial<OverviewInput>) =>
    overview(input)
      .steps.filter((step) => step.done)
      .map((step) => step.key)

  it('is all three steps for a new draft', () => {
    expect(overview({ event: fresh, taskCount: 0 }).steps).toEqual([
      { key: 'publish', done: false },
      { key: 'task', done: false },
      { key: 'people', done: false },
    ])
  })

  it('keeps a done step in the list until the last one is done', () => {
    expect(done({ event: fresh, taskCount: 1, draftCount: 1 })).toEqual(['task'])
    expect(done({ event: fresh, taskCount: 0, invitationCount: 1 })).toEqual(['people'])
    expect(done({ event: event({ status: 'draft', member_count: 2 }), taskCount: 0 })).toEqual([
      'people',
    ])
    expect(done({ event: event({ member_count: 1 }), taskCount: 0 })).toEqual(['publish'])
    expect(done({ event: event({ status: 'archived' }), taskCount: 0 })).toEqual([
      'publish',
      'people',
    ])
    expect(overview().steps).toEqual([])
  })

  it('takes an event that says neither status nor people for a new one', () => {
    const bare = event({ status: undefined, member_count: undefined })
    expect(done({ event: bare, taskCount: 0 })).toEqual([])
  })

  it('no longer matters once the event is over', () => {
    expect(overview({ event: { ...fresh, is_expired: true }, taskCount: 0 }).steps).toEqual([])
  })
})

describe('what comes after', () => {
  it('starts only when the event is over', () => {
    expect(overview({ usesVouchers: true }).after).toEqual([])
    expect(overview({ event: event({ is_expired: true }) }).after).toEqual(['hours', 'clone'])
  })

  it('includes the vouchers of an event that has some', () => {
    expect(overview({ event: event({ is_expired: true }), usesVouchers: true }).after).toEqual([
      'hours',
      'vouchers',
      'clone',
    ])
  })
})
