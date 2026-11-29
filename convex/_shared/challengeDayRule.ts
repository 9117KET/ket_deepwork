/**
 * convex/_shared/challengeDayRule.ts
 *
 * What makes a challenge day count. Pure, and shared by the server (which
 * refuses an act on an empty day) and the client (which scores the season),
 * so the two can never disagree.
 *
 * The rule (29 Nov 2026): a day counts when the member showed up, by locking
 * in or by checking in, and the day holds at least one task. Finishing the
 * tasks is not required, and the check-in is optional. Before this a "full
 * day" needed both acts and neither needed a task, so an empty day could
 * score and a planned one could score as half.
 *
 * It is a read rule over the row as stored. No row is rewritten: a past day
 * stamped on an empty list simply stops counting.
 */

/** The three counts every stored summary has carried since the first release. */
export interface SummaryCounts {
  top3?: unknown[]
  tasksTotal?: number
  privateCount?: number
}

export interface DayRuleRow {
  planSetAt?: number | null
  checkinAt?: number | null
  summary?: SummaryCounts | null
}

const whole = (n: number | undefined): number => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

/**
 * Root tasks on the day, private ones included: the visible Top 3 (or the
 * first visible tasks standing in for it), the other visible tasks, and the
 * private ones. The three never overlap, so their sum is the day's list.
 * Subtasks are not counted; a subtask always has a parent that is.
 */
export function summaryTaskCount(summary: SummaryCounts | null | undefined): number {
  if (!summary) return 0
  return (Array.isArray(summary.top3) ? summary.top3.length : 0) + whole(summary.tasksTotal) + whole(summary.privateCount)
}

/** Locked in or checked in. */
export function showedUp(row: DayRuleRow | null | undefined): boolean {
  return Boolean(row?.planSetAt || row?.checkinAt)
}

/** The day counts: the member showed up and the day holds a task. */
export function dayCounts(row: DayRuleRow | null | undefined): boolean {
  return showedUp(row) && summaryTaskCount(row?.summary) >= 1
}

/** The `ConvexError` code on an act refused because the day has no task. */
export const NO_TASKS_CODE = "noTasks"
export const LOCK_IN_NEEDS_TASK = "Add at least one task before you lock in"
export const CHECK_IN_NEEDS_TASK = "Add at least one task before you check in"
