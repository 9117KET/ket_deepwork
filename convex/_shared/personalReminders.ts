/**
 * convex/_shared/personalReminders.ts
 *
 * When does someone outside a challenge get the daily "plan your day" email?
 * Pure rules, shared by the cron's claim, the settings query and the client's
 * sheet, so all three agree on one send time.
 *
 * The send time follows the person: the median time they first added a task
 * to a day, over their last 14 planned days, plus 30 minutes, so the email
 * reads "you'd normally have planned by now". With fewer than 3 such days it
 * is their own fallback time (08:00 unless changed). A day planned the evening
 * before still counts as planned, but its stamp says nothing about mornings,
 * so it is left out of the median. Feature record:
 * docs/features/2026-12-19-personal-reminders.md.
 */

import { hhmmToMinutes, localDateAndMinutes } from "./challengeReminders"

export const DEFAULT_FALLBACK_TIME = "08:00"
/** How many days of first-task stamps are kept and read. */
export const HISTORY_DAYS = 14
/** Below this many morning stamps, the fallback time is used. */
export const MIN_SAMPLES = 3
/** The email comes this long after the usual time. */
export const GRACE_MIN = 30
/** Never later than 21:00: past it, "plan your day" is no longer useful. */
export const LATEST_SEND_MIN = 21 * 60
/** Never earlier than 05:00, whatever the stamps say (a plan made at 00:30 is not a morning). */
export const EARLIEST_SEND_MIN = 5 * 60
/**
 * The email is due only this long after its send time. Without a window, a
 * row made or switched on in the afternoon (a new sign-up, a re-enable, a
 * return after weeks away) would get "plan your day" at the next sweep.
 */
export const SEND_WINDOW_MIN = 120
/** Not emailed after this long without opening the app. */
export const SEEN_WITHIN_MS = 14 * 24 * 60 * 60 * 1000

export interface PlannedStamp {
  /** The day that was planned, ISO. */
  date: string
  /** When its first task reached the server, epoch ms. */
  at: number
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

export function isHhmm(value: string): boolean {
  return HHMM.test(value)
}

export function minutesToHhmm(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

/** `iso` moved by `delta` days; UTC arithmetic, so DST cannot skew it. */
export function shiftIsoDay(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

/**
 * The usual minute of the day this person first plans, or null with fewer
 * than `MIN_SAMPLES` morning stamps in the `HISTORY_DAYS` before `today`.
 */
export function usualPlanMinutes(stamps: PlannedStamp[], timezone: string, today: string): number | null {
  const from = shiftIsoDay(today, -HISTORY_DAYS)
  const minutes: number[] = []
  for (const s of stamps) {
    if (s.date >= today || s.date < from) continue
    const local = localDateAndMinutes(s.at, timezone)
    // Planned the evening before (or any other day): not a morning sample.
    if (local.date !== s.date) continue
    minutes.push(local.minutes)
  }
  if (minutes.length < MIN_SAMPLES) return null
  minutes.sort((a, b) => a - b)
  const mid = Math.floor(minutes.length / 2)
  return minutes.length % 2 === 1 ? minutes[mid] : Math.round((minutes[mid - 1] + minutes[mid]) / 2)
}

/** The minute of the day the email goes, from the usual time or the fallback. */
export function sendMinutes(usual: number | null, fallbackTime: string): number {
  const base = usual === null ? hhmmToMinutes(isHhmm(fallbackTime) ? fallbackTime : DEFAULT_FALLBACK_TIME) : usual + GRACE_MIN
  return Math.max(EARLIEST_SEND_MIN, Math.min(base, LATEST_SEND_MIN))
}

export interface PersonalReminderRow {
  enabled: boolean
  timezone: string
  fallbackTime: string
  lastSeenAt: number
  plannedAt: PlannedStamp[]
  /** The local date already dealt with: emailed, or found planned or covered by a challenge. */
  handledDate?: string
}

export interface PersonalDue {
  localDate: string
  usualMinutes: number | null
  sendMinutes: number
}

/**
 * Is the email due now? Only the cheap checks: whether the day already has a
 * task in the planner, and whether a challenge covers it, are the caller's,
 * because they need reads.
 */
export function personalReminderDue(row: PersonalReminderRow, nowMs: number): PersonalDue | null {
  if (!row.enabled) return null
  if (nowMs - row.lastSeenAt > SEEN_WITHIN_MS) return null
  const { date, minutes } = localDateAndMinutes(nowMs, row.timezone)
  if (row.handledDate === date) return null
  if (row.plannedAt.some((s) => s.date === date)) return null
  const usual = usualPlanMinutes(row.plannedAt, row.timezone, date)
  const at = sendMinutes(usual, row.fallbackTime)
  if (minutes < at || minutes >= at + SEND_WINDOW_MIN) return null
  return { localDate: date, usualMinutes: usual, sendMinutes: at }
}

/** The stamps with `stamp` added: one per date, the newest `HISTORY_DAYS` kept. */
export function withPlannedStamp(stamps: PlannedStamp[], stamp: PlannedStamp): PlannedStamp[] {
  if (stamps.some((s) => s.date === stamp.date)) return stamps
  return [...stamps, stamp].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-HISTORY_DAYS)
}
