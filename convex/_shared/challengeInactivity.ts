/**
 * convex/_shared/challengeInactivity.ts
 *
 * When does a quiet member put a challenge at risk? Pure rules, judged per
 * member on the member's own clock by the 15-minute sweep. Only full local
 * days count (yesterday backwards), never today: today is still open.
 *
 * A day is missed when the member's row for it has neither a lock-in nor a
 * check-in, or when there is no row at all (a member who never opens the
 * planner leaves no row, and that is the quietest day of all). Days before
 * the start, before the day after the member joined, or up to a reopen are
 * nobody's fault and never count.
 *
 * One missed day ⇒ the member is warned (owner's rule, 7 Dec 2026). Three in
 * a row, the warning still on file ⇒ the member is dropped and the others
 * carry on; a member alone in the challenge closes it instead. Each member
 * carries their own warning, so any number can be warned at once. Any act
 * clears it; the mutations do that at once, the sweep does it when it sees
 * the run broken. Nobody is judged before their plan deadline, or on a day
 * they already acted: until then they may still check in for yesterday.
 */

/** Missed days that raise the warning. */
export const WARN_AFTER_DAYS = 1
/** Missed days in a row, warning on file, that drop the member (or close a challenge they are alone in). */
export const CLOSE_AFTER_DAYS = 3

const DAY_MS = 24 * 60 * 60 * 1000

/** `iso` moved by `n` days; UTC arithmetic, so DST cannot skew it. */
function shiftIso(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

/** Whole days from `a` to `b`, both ISO dates. */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)
}

/**
 * The last `n` full local dates before `today`, oldest first, keeping only
 * those on or after both the member's join date and the challenge's start.
 */
export function countableDates(memberJoinedDate: string, startDate: string, today: string, n: number): string[] {
  const from = memberJoinedDate > startDate ? memberJoinedDate : startDate
  const out: string[] = []
  for (let back = n; back >= 1; back--) {
    const date = shiftIso(today, -back)
    if (date >= from) out.push(date)
  }
  return out
}

/**
 * The first date a member can be judged on, before the start is applied:
 * the later of the day after they joined and the day after the challenge's
 * latest reopen. The join day never counts (someone who joins at 23:50 has
 * had no day), and neither does a day spent closed or the reopen day itself
 * (part of it was spent closed, and the others may not have seen the reopen
 * yet). A member who joined before the start is judged from the start, which
 * `countableDates` applies. Pass the result to `countableDates`.
 */
export function inactivityFrom(memberJoinedDate: string, reopenedDate: string | undefined): string {
  const afterJoin = shiftIso(memberJoinedDate, 1)
  if (reopenedDate === undefined) return afterJoin
  const afterReopen = shiftIso(reopenedDate, 1)
  return afterReopen > afterJoin ? afterReopen : afterJoin
}

export interface InactivityRow {
  date: string
  planSetAt?: number | null
  checkinAt?: number | null
}

/**
 * The length of the run of missed days ending at the last of `dates` (the
 * member's countable local dates, oldest first). A date with no row in
 * `rows` is missed, exactly like a row with neither stamp.
 */
export function missedRun(rows: InactivityRow[], dates: string[]): number {
  const byDate = new Map(rows.map((r) => [r.date, r]))
  let run = 0
  for (let i = dates.length - 1; i >= 0; i--) {
    const row = byDate.get(dates[i]!)
    if (row && (row.planSetAt || row.checkinAt)) break
    run++
  }
  return run
}

export type InactivityDecision = "warn" | "close" | "clear" | null

/** A member's own warning: the first missed day it counted, and when it went out. */
export interface MemberWarning {
  missedSince: string
  issuedAt?: number
}

/**
 * What the sweep does about one member, from their own warning.
 *
 * - No warning and `missed` ≥ 1 ⇒ "warn".
 * - Warned: `missed` < 1 ⇒ "clear" (the run was broken); `missed` ≥ 3 ⇒
 *   "close", but only once two full days have passed since the warning's
 *   day (`missedSince`, `lastDate` the newest countable date). Without that,
 *   a member seen for the first time with a long run would be warned and
 *   dropped in two sweeps fifteen minutes apart, with no day to answer.
 */
export function inactivityDecision(args: {
  missed: number
  warning: MemberWarning | null | undefined
  /** The newest countable date (normally yesterday). Omitted, a warning on file closes at three. */
  lastDate?: string
}): InactivityDecision {
  const { missed, warning } = args
  if (!warning) return missed >= WARN_AFTER_DAYS ? "warn" : null
  if (missed < WARN_AFTER_DAYS) return "clear"
  if (missed < CLOSE_AFTER_DAYS) return null
  if (args.lastDate !== undefined && daysBetween(warning.missedSince, args.lastDate) < CLOSE_AFTER_DAYS - 1) return null
  return "close"
}

/** The first missed day a new warning counts: with a one-day rule, the newest countable date. */
export function warningMissedSince(dates: string[]): string {
  return dates[dates.length - WARN_AFTER_DAYS] ?? dates[0] ?? ""
}

/** "HH:MM" as minutes after midnight. */
function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/**
 * May the sweep warn or drop this member now? Not before their plan deadline
 * on their own clock (until then they may still check in for yesterday), and
 * not on a day they already locked in or checked in: an act today means they
 * are here, whatever the days before say. A "clear" is always allowed.
 */
export function inactivityJudgeable(args: { localMinutes: number; planDeadline: string; actedToday: boolean }): boolean {
  if (args.actedToday) return false
  return args.localMinutes >= minutesOf(args.planDeadline)
}
