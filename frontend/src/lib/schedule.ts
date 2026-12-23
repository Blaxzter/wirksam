/**
 * What a rota's schedule form accepts, shared by the task wizard, its edit page
 * and "Add shifts", so all three stop at the same mistakes before the server
 * answers in its own words.
 */

/** "HH:MM" as minutes since midnight, or null while a field holds no time. */
export function clockMinutes(time: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(time ?? '')
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

/** Both are times and the end comes after the start. */
export function endsAfterStart(start: string, end: string): boolean {
  const [from, to] = [clockMinutes(start), clockMinutes(end)]
  return from !== null && to !== null && to > from
}

/** A whole number of people, one at least. An emptied number field gives ''. */
export function isPeopleCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

export interface ScheduleInput {
  startTime: string
  endTime: string
  shiftMinutes: number
  people: unknown
  /** Days with times of their own; one without a date yet is left out of the plan. */
  exceptions: ReadonlyArray<{ date: string; startTime: string; endTime: string }>
}

/** Nothing in the schedule form is missing or impossible. */
export function isScheduleComplete(s: ScheduleInput): boolean {
  return (
    endsAfterStart(s.startTime, s.endTime) &&
    s.shiftMinutes >= 1 &&
    isPeopleCount(s.people) &&
    s.exceptions.every((e) => !e.date || endsAfterStart(e.startTime, e.endTime))
  )
}
