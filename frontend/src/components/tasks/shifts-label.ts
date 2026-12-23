import type { FeedTaskItem } from '@/client/types.gen'

type Translate = (key: string, named?: Record<string, unknown>, plural?: number) => string

/**
 * What there is to book, over every shift still to come rather than the days
 * on screen: a task whose only shift is ten days out is listed, and saying
 * "0 available" next to it read as "nothing to book here".
 */
export function shiftsLabel(
  task: Pick<FeedTaskItem, 'open_shifts' | 'next_shift_date'>,
  t: Translate,
): string {
  const open = task.open_shifts ?? 0
  if (open > 0) return t('duties.tasks.quickView.openShifts', { count: open }, open)
  if (task.next_shift_date) return t('duties.tasks.quickView.allTaken')
  return t('duties.tasks.quickView.noUpcoming')
}
