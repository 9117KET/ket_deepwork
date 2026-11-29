/**
 * convex/_shared/plannerLimits.ts
 *
 * Server-side bounds on what one account may write to `plannerDays` and
 * `userSettings`. Pure. Until 29 Nov 2026 the only cap (25 days a sync) lived
 * in the client, so any signed-in caller could write unlimited rows of up to
 * 1 MB each and fill the database for everyone (security baseline S3).
 *
 * The numbers are far above honest use: a real day is a few KB (110 days were
 * ~610 KB in June 2026) and the client never sends more than 25 days a call.
 * The date window bounds the rows one account can ever hold, without a count
 * query on every write.
 */

/** Days per `upsertMany` call. The client's `MAX_DAYS_PER_SYNC` is the same number. */
export const MAX_DAYS_PER_CALL = 25
/** Serialized size of one day, in characters of JSON. */
export const MAX_DAY_BYTES = 100_000
/** Serialized size of one settings write. `activeDays` grows by a date a day, hence the room. */
export const MAX_SETTINGS_BYTES = 250_000
/** The first year a planner day may carry, and how many years ahead of now. */
export const MIN_DAY_YEAR = 2020
export const MAX_YEARS_AHEAD = 2

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar date (no 30 Feb, no month 13) inside the window. */
export function isPlausibleDay(date: string, nowMs: number): boolean {
  const m = ISO_DATE.exec(date)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const ms = Date.UTC(y, mo - 1, d)
  if (new Date(ms).toISOString().slice(0, 10) !== date) return false
  return y >= MIN_DAY_YEAR && y <= new Date(nowMs).getUTCFullYear() + MAX_YEARS_AHEAD
}

/** Why a day is refused, or null. */
export function plannerDayProblem(day: { date: string }, nowMs: number): string | null {
  if (!isPlausibleDay(day.date, nowMs)) return "That date is not a day the planner can hold"
  if (JSON.stringify(day).length > MAX_DAY_BYTES) return "That day is too large to save"
  return null
}
