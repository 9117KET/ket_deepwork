/**
 * convex/_shared/challengeReminders.ts
 *
 * When does a challenge member get a reminder email? Pure rules — no Convex,
 * no DOM — so the cron, the mutation that claims reminders and the client
 * (which needs a partner's local date) all agree on one definition.
 *
 * A reminder is owed when the member's *local* clock is past a deadline and
 * the day's row carries no stamp for it. Repeats are spaced and capped per
 * day, so a forgotten plan costs four emails, not forty. Only the plan is
 * chased, from its deadline until 21:30: the check-in is optional (29 Nov
 * 2026), and a member who has shown up either way owes the day nothing.
 */

import { tzOffsetMs } from "./calendarTime"

/** Plan reminders: from the plan deadline, every two hours, four at most. */
export const PLAN_REPEAT_MIN = 120
export const PLAN_MAX_PER_DAY = 4
/**
 * 21:30 local: where the evening starts. Plan reminders stop here, and a
 * check-in deadline must fall after it. Check-in reminders used to start
 * here; none are sent any more.
 */
export const CHECKIN_START = "21:30"

/**
 * What an email from the sweep is about. `reminderDecision` only ever returns
 * "plan" or "checkin"; "warning", "closed" and "dropped" (a quiet member
 * dropped from a group of three or more) come from the inactivity rules
 * (`challengeInactivity.ts`), sent through the same claim-then-send path.
 */
export type ReminderKind = "plan" | "checkin" | "warning" | "closed" | "dropped"

export interface ReminderDayRow {
  planSetAt?: number
  checkinAt?: number
  remindersSent?: { plan: number; checkin: number; lastAt?: number }
}

export interface ReminderDecision {
  kind: "plan" | "checkin"
  localDate: string
}

export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone })
    return true
  } catch {
    return false
  }
}

const pad = (n: number) => String(n).padStart(2, "0")

/** The ISO date and minutes-since-midnight that `nowMs` is in `timezone`. */
export function localDateAndMinutes(nowMs: number, timezone: string): { date: string; minutes: number } {
  const wall = new Date(nowMs + tzOffsetMs(new Date(nowMs), timezone))
  const date = `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`
  return { date, minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes() }
}

export function reminderDecision(args: {
  nowMs: number
  timezone: string
  planDeadline: string
  checkinDeadline: string
  startDate: string
  endDate: string
  dayRow: ReminderDayRow | null
}): ReminderDecision | null {
  const { date, minutes } = localDateAndMinutes(args.nowMs, args.timezone)
  if (date < args.startDate || date > args.endDate) return null

  const sent = args.dayRow?.remindersSent ?? { plan: 0, checkin: 0 }
  const sinceLastMin = sent.lastAt == null ? Number.POSITIVE_INFINITY : (args.nowMs - sent.lastAt) / 60_000

  const quietFrom = hhmmToMinutes(CHECKIN_START)
  const planDeadline = hhmmToMinutes(args.planDeadline)
  if (minutes >= planDeadline && minutes < quietFrom) {
    const shownUp = Boolean(args.dayRow?.planSetAt || args.dayRow?.checkinAt)
    if (!shownUp && sent.plan < PLAN_MAX_PER_DAY && sinceLastMin >= PLAN_REPEAT_MIN) {
      return { kind: "plan", localDate: date }
    }
  }
  return null
}
