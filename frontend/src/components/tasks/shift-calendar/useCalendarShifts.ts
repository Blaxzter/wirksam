import { ref, shallowRef, watch } from 'vue'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import type { FeedShiftEntry, ShiftWindowResponse } from '@/client/types.gen'
import { toastApiError } from '@/lib/api-errors'
import { addDays, dayOffset } from '@/lib/availability-grid'

import { type TaskDayPlan, emptyPlan, planTaskDay, sortPlans } from './day-plan'
import type { CalendarTask, DateRange } from './types'

const key = (taskId: string, date: string) => `${taskId}|${date}`

export interface DayPlans {
  /** False while the day's shifts are on their way. */
  ready: boolean
  plans: TaskDayPlan[]
}

/**
 * The shifts behind the calendar's day lists.
 *
 * The calendar feed only counts shifts per task (`total_shifts`), so what is
 * on when is read per task, for the dates on screen and only for tasks that
 * have a shift there. It runs when the feed has answered, not when the dates
 * change: before that the counts belong to the dates shown before.
 */
export function useCalendarShifts(options: {
  tasks: () => readonly CalendarTask[]
  range: () => DateRange
  /** The feed for the dates on screen is still loading. */
  loading: () => boolean
  /** Month and week on a wide screen draw bars and need no shifts. */
  enabled: () => boolean
}) {
  const { get } = useAuthenticatedClient()
  const byDay = shallowRef(new Map<string, FeedShiftEntry[]>())
  const failed = ref(false)
  let run = 0

  async function load() {
    const id = ++run
    if (!options.enabled() || options.loading()) return
    const { from, to } = options.range()
    const days = dayOffset(from, to) + 1
    const tasks = options
      .tasks()
      .filter((t) => t.start_date <= to && t.end_date >= from && typeof t.total_shifts === 'number')

    let error: unknown = null
    const loaded = await Promise.all(
      tasks.map(async (task) => {
        if (task.total_shifts === 0) return { task, shifts: [] as FeedShiftEntry[] }
        try {
          const res = await get<{ data: ShiftWindowResponse }>({
            url: `/tasks/${task.id}/shift-window`,
            query: { start_date: from, days },
          })
          return { task, shifts: res.data.shifts }
        } catch (e) {
          error = e
          return null
        }
      }),
    )
    if (id !== run) return

    const next = new Map(byDay.value)
    for (const entry of loaded) {
      if (!entry) continue
      for (let i = 0; i < days; i += 1) next.set(key(entry.task.id, addDays(from, i)), [])
      for (const shift of entry.shifts) next.get(key(entry.task.id, shift.date))?.push(shift)
    }
    byDay.value = next
    failed.value = error !== null
    if (error) toastApiError(error)
  }

  watch([options.tasks, options.enabled, options.loading], load, { immediate: true })

  /**
   * The tasks of one day with their times. Tasks without a shift that day are
   * left out, except with `includeEmpty`, and then only the viewer's own to
   * run: a draft without shifts should not vanish for whoever prepares it.
   */
  function plansOn(date: string, { includeEmpty = false } = {}): DayPlans {
    const plans: TaskDayPlan[] = []
    let ready = !options.loading()
    for (const task of options.tasks()) {
      if (task.start_date > date || task.end_date < date) continue
      const shifts = byDay.value.get(key(task.id, date))
      if (shifts) {
        const plan = planTaskDay(task, date, shifts)
        if (plan.state !== 'none' || (includeEmpty && task.can_manage)) plans.push(plan)
      } else if (failed.value) {
        plans.push(emptyPlan(task, 'unknown'))
      } else {
        ready = false
      }
    }
    return { ready, plans: sortPlans(plans) }
  }

  return { plansOn }
}
