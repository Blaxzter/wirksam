import type { EventRead } from '@/client/types.gen'

export interface OverviewInput {
  event: EventRead
  /** Drafts included. */
  taskCount: number
  draftCount: number
  /** Invitations somebody can still accept. */
  invitationCount: number
  joinRequestCount: number
  usesVouchers: boolean
  /** The app has this event open. */
  isSelected: boolean
}

export type WaitingKey = 'requests' | 'teams' | 'drafts'
export type StepKey = 'publish' | 'task' | 'people'
export type AfterKey = 'hours' | 'vouchers' | 'clone'

/**
 * What the event overview asks of an organiser: what waits for them, what is
 * still to set up before the event, and what is left to do after it.
 */
export function manageOverview(input: OverviewInput): {
  waiting: { key: WaitingKey; count: number }[]
  /** Empty once everything is done, or the event is over. */
  steps: { key: StepKey; done: boolean }[]
  /** Empty until the event is over. */
  after: AfterKey[]
} {
  const { event, usesVouchers } = input
  const over = event.is_expired

  const waiting: { key: WaitingKey; count: number }[] = [
    { key: 'requests', count: input.joinRequestCount },
    { key: 'teams', count: event.pending_team_request_count ?? 0 },
    // The task list shows the selected event only, and none that is over.
    { key: 'drafts', count: input.isSelected && !over ? input.draftCount : 0 },
  ]

  const steps: { key: StepKey; done: boolean }[] = [
    { key: 'publish', done: (event.status ?? 'draft') !== 'draft' },
    { key: 'task', done: input.taskCount > 0 },
    { key: 'people', done: (event.member_count ?? 0) > 1 || input.invitationCount > 0 },
  ]

  const after: AfterKey[] = usesVouchers ? ['hours', 'vouchers', 'clone'] : ['hours', 'clone']

  return {
    waiting: waiting.filter(({ count }) => count > 0),
    steps: over || steps.every(({ done }) => done) ? [] : steps,
    after: over ? after : [],
  }
}
