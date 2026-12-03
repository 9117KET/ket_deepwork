/**
 * domain/challenge.ts
 *
 * Pure logic for the two-person accountability challenge: what a partner is
 * shown of a day, where today sits in the span, the line that gets pasted
 * into WhatsApp, and the week's tallies for Review. No React, no Convex.
 *
 * The summary is the whole privacy model. The partner never reads planner
 * rows; they read this object, built here from the day and sent as-is. A
 * task marked private is counted so the day's shape is honest, but never
 * titled.
 */

import type { DayState, HabitDefinition } from './types'
import { computeDailyDeepWorkMinutes } from './stats'
import { computeDayCompletion } from './dayCompletion'
import { dayCounts, showedUp, type SummaryCounts } from '../../convex/_shared/challengeDayRule'

export interface ChallengeSummary {
  top3: { title: string; isDone: boolean }[]
  /**
   * True when the member set no Top 3 and `top3` holds the first visible
   * tasks on their list instead, so the partner still sees what the day is
   * about. Those tasks are then left out of `tasksDone`/`tasksTotal`.
   */
  top3FromTasks?: boolean
  tasksDone: number
  tasksTotal: number
  /**
   * Every visible task outside the Top 3 (the same set `tasksDone` and
   * `tasksTotal` count), so the partner sees the whole day. A task marked
   * private ("Hide from challenge") is left out and counted in `privateCount`.
   * Optional: rows written before 7 Nov 2026 carry only the counts.
   */
  tasks?: { title: string; isDone: boolean }[]
  privateCount: number
  deepWorkMinutes: number
  habitsDone: number
  habitsTotal: number
  /**
   * Whole minutes planned for the day over every root task, private ones
   * included (`computeDayCompletion`). Optional: rows written before it and
   * old clients lack it.
   */
  plannedMinutes?: number
  /** Whole minutes earned by ticks, rounded down and never above `plannedMinutes`. */
  doneMinutes?: number
}

export interface ChallengeSpan {
  startDate: string
  endDate: string
}

export interface ChallengeProgress {
  /** 1-based, clamped into the span. */
  dayNumber: number
  totalDays: number
  /** Days after today that are still in the span. */
  daysLeft: number
  phase: 'upcoming' | 'active' | 'ended'
}

/** The fields the grids and tallies need; both the own row and the partner view satisfy it. */
export interface ChallengeDayLike {
  date: string
  planSetAt?: number | null
  checkinAt?: number | null
  dontsBroken?: string[]
  /** The published summary; its three counts say whether the day holds a task. */
  summary?: SummaryCounts | null
}

const DAY_MS = 86_400_000

function utcDay(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y!, m! - 1, d!)
}

function isoOfUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function buildChallengeSummary(day: DayState | undefined, habitDefinitions: HabitDefinition[]): ChallengeSummary {
  const roots = (day?.tasks ?? []).filter((t) => !t.parentId)
  const mustDo = roots.filter((t) => t.sectionId === 'mustDo')
  const rest = roots.filter((t) => t.sectionId !== 'mustDo')
  const restVisible = rest.filter((t) => !t.isPrivate)
  // No Top 3 at all: lead with the list's first three instead of a bare count.
  // A Top 3 that exists but is all private does not fall back — that would put
  // other tasks where the member chose to show nothing.
  const fromTasks = mustDo.length === 0 && restVisible.length > 0
  const top3 = fromTasks ? restVisible.slice(0, 3) : mustDo.filter((t) => !t.isPrivate)
  const counted = fromTasks ? restVisible.slice(3) : restVisible
  const habitsDone = habitDefinitions.filter((h) => day?.habitCompletions?.[h.id] === true).length
  // Planned time counts private tasks too, like `privateCount`: counted, never
  // titled. Two minute totals say how big the day was, not what was in it, and
  // leaving private work out would make an honest day read as a short one.
  const completion = computeDayCompletion(day?.tasks ?? [])
  const plannedMinutes = Math.round(completion.plannedMinutes)
  const doneMinutes = Math.min(Math.floor(completion.doneMinutes), plannedMinutes)
  return {
    top3: top3.map((t) => ({ title: t.title, isDone: t.isDone })),
    ...(fromTasks ? { top3FromTasks: true } : {}),
    tasksDone: counted.filter((t) => t.isDone).length,
    tasksTotal: counted.length,
    tasks: counted.map((t) => ({ title: t.title, isDone: t.isDone })),
    privateCount: roots.filter((t) => t.isPrivate).length,
    deepWorkMinutes: computeDailyDeepWorkMinutes(day),
    habitsDone,
    habitsTotal: habitDefinitions.length,
    plannedMinutes,
    doneMinutes,
  }
}

/**
 * Share of the day's planned minutes done, 0..100, rounded down. Null when
 * nothing was planned or the summary predates the field: an empty day is not
 * 0% of anything.
 */
export function dayCompletionPercent(summary: ChallengeSummary | undefined): number | null {
  const planned = summary?.plannedMinutes
  if (planned === undefined || planned <= 0) return null
  return clampPercent(Math.floor((100 * (summary?.doneMinutes ?? 0)) / planned))
}

/**
 * The season's planned time done, weighted by length: minutes done over
 * minutes planned across the rows given (the caller passes the days reached),
 * never an average of daily percentages. Rows without the fields add nothing.
 */
export function seasonCompletion(rows: { summary?: ChallengeSummary }[]): { planned: number; done: number; percent: number | null } {
  let planned = 0
  let done = 0
  for (const row of rows) {
    const p = row.summary?.plannedMinutes
    if (p === undefined || p <= 0) continue
    planned += p
    done += Math.min(row.summary?.doneMinutes ?? 0, p)
  }
  return { planned, done, percent: planned > 0 ? clampPercent(Math.floor((100 * done) / planned)) : null }
}

function clampPercent(n: number): number {
  return Math.min(100, Math.max(0, n))
}

/** Day arithmetic in UTC so a DST change can never make a 92-day span count 91 or 93. */
export function challengeProgress(span: ChallengeSpan, todayIso: string): ChallengeProgress {
  const totalDays = Math.max(1, Math.round((utcDay(span.endDate) - utcDay(span.startDate)) / DAY_MS) + 1)
  const offset = Math.round((utcDay(todayIso) - utcDay(span.startDate)) / DAY_MS)
  const phase = offset < 0 ? 'upcoming' : offset >= totalDays ? 'ended' : 'active'
  const dayNumber = Math.min(Math.max(offset + 1, 1), totalDays)
  const daysLeft = phase === 'upcoming' ? totalDays : phase === 'ended' ? 0 : totalDays - dayNumber
  return { dayNumber, totalDays, daysLeft, phase }
}

/** Every ISO date in the span, first to last. */
export function challengeDates(span: ChallengeSpan): string[] {
  const out: string[] = []
  const end = utcDay(span.endDate)
  for (let ms = utcDay(span.startDate); ms <= end; ms += DAY_MS) out.push(isoOfUtc(ms))
  return out
}

/**
 * One member's day on the grid. `full`: they showed up (locked in or checked
 * in) and the day holds a task; that is the whole day, the check-in is
 * optional. `noTasks`: they showed up on an empty list, which counts for
 * nothing (the old rules allowed it; the server now refuses it). `none`:
 * missed. The rule itself is `convex/_shared/challengeDayRule.ts`.
 */
export type DayCellState = 'full' | 'noTasks' | 'none' | 'future'

export function dayCellState(row: ChallengeDayLike | undefined, date: string, todayIso: string): DayCellState {
  if (date > todayIso) return 'future'
  if (dayCounts(row)) return 'full'
  if (showedUp(row)) return 'noTasks'
  // Today is still open: nothing is missed until the day is over.
  return date === todayIso ? 'future' : 'none'
}

/** A stamp's time of day, in the viewer's locale. */
export function formatClock(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(ms))
}

export function formatDeepMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}m`
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`
}

/** The line a member pastes into the chat. WhatsApp is the ping; this app is the record. */
export function buildShareText(args: {
  kind: 'plan' | 'checkin'
  displayName: string
  progress: ChallengeProgress
  summary: ChallengeSummary
  note?: string | null
  dontsBroken?: string[]
}): string {
  const { kind, displayName, progress, summary } = args
  const head =
    kind === 'plan'
      ? `Plan locked — Day ${progress.dayNumber}/${progress.totalDays} (${progress.daysLeft} left)`
      : `Checked in — Day ${progress.dayNumber}/${progress.totalDays} (${progress.daysLeft} left)`
  const lines = [head]
  if (summary.top3.length > 0) {
    lines.push(`${summary.top3FromTasks ? 'Tasks' : 'Top 3'}: ${summary.top3.map((t) => `${t.isDone ? '✅' : '⬜'} ${t.title}`).join(' · ')}`)
  }
  const extras: string[] = []
  if (summary.tasksTotal > 0) {
    extras.push(kind === 'plan' ? `+${summary.tasksTotal} more` : `+${summary.tasksDone}/${summary.tasksTotal} more`)
  }
  if (summary.privateCount > 0) extras.push(`${summary.privateCount} private`)
  if (extras.length > 0) lines.push(extras.join(', '))
  if (kind === 'checkin') {
    const facts: string[] = []
    if (summary.deepWorkMinutes > 0) facts.push(`Deep work ${formatDeepMinutes(summary.deepWorkMinutes)}`)
    if (summary.habitsTotal > 0) facts.push(`Habits ${summary.habitsDone}/${summary.habitsTotal}`)
    if (facts.length > 0) lines.push(facts.join(' · '))
    if (args.dontsBroken && args.dontsBroken.length > 0) lines.push(`Broke: ${args.dontsBroken.join(', ')}`)
    const note = args.note?.trim()
    if (note) lines.push(note)
  }
  lines.push(`— ${displayName}`)
  return lines.join('\n')
}

/** A pasted invite link, or a bare token, becomes a token. Anything else is null. */
export function extractInviteToken(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    const token = url.searchParams.get('invite')
    return token && token.trim() ? token.trim() : null
  } catch {
    return /^[A-Za-z0-9-]{8,}$/.test(trimmed) ? trimmed : null
  }
}

function byDate<T extends ChallengeDayLike>(rows: T[]): Map<string, T> {
  return new Map(rows.map((r) => [r.date, r]))
}

/** Days in `dates` that count for both members. */
export function bothLockedDays(mine: ChallengeDayLike[], partner: ChallengeDayLike[], dates: string[]): number {
  const a = byDate(mine)
  const b = byDate(partner)
  return dates.filter((d) => dayCounts(a.get(d)) && dayCounts(b.get(d))).length
}

/**
 * Consecutive days, ending at `untilIso`, that count for both members (each
 * showed up and had a task). An unfinished `untilIso` (today, usually) is
 * skipped rather than counted as a break.
 */
export function jointStreak(
  mine: ChallengeDayLike[],
  partner: ChallengeDayLike[],
  untilIso: string,
  startDate: string,
): number {
  const a = byDate(mine)
  const b = byDate(partner)
  const complete = (d: string) => dayCounts(a.get(d)) && dayCounts(b.get(d))
  let ms = utcDay(untilIso)
  if (!complete(isoOfUtc(ms))) ms -= DAY_MS
  let streak = 0
  while (isoOfUtc(ms) >= startDate && complete(isoOfUtc(ms))) {
    streak++
    ms -= DAY_MS
  }
  return streak
}

/**
 * Days of a Review week that count toward its denominators: those already
 * reached (today included) and inside the challenge's span.
 */
export function reviewWeekElapsed(weekDates: string[], todayIso: string, span: ChallengeSpan): number {
  return weekDates.filter((d) => d <= todayIso && d >= span.startDate && d <= span.endDate).length
}

/** "1 Oct", in the viewer's locale; ISO dates stay out of the UI. */
export function formatShortDate(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(utcDay(iso)))
}

/** One member's season so far, for the scoreboard. */
export interface MemberSeason {
  /** Days that count: showed up, with at least one task. */
  fullDays: number
  /** Days of the span already reached, today included. */
  pastDays: number
  /** Consecutive full days ending today, or yesterday while today is unfinished. */
  streak: number
  /** Earned deep work across the season, from the published summaries. */
  deepMinutes: number
}

export function memberSeason(
  rows: (ChallengeDayLike & { summary?: (SummaryCounts & { deepWorkMinutes: number }) | null })[],
  dates: string[],
  todayIso: string,
): MemberSeason {
  const rowsByDate = byDate(rows)
  const reached = dates.filter((d) => d <= todayIso)
  const full = (d: string) => dayCellState(rowsByDate.get(d), d, todayIso) === 'full'
  let i = reached.length - 1
  if (i >= 0 && !full(reached[i]!)) i--
  let streak = 0
  while (i >= 0 && full(reached[i]!)) {
    streak++
    i--
  }
  let deepMinutes = 0
  for (const d of reached) deepMinutes += rowsByDate.get(d)?.summary?.deepWorkMinutes ?? 0
  return { fullDays: reached.filter(full).length, pastDays: reached.length, streak, deepMinutes }
}

/**
 * The span laid out as calendar weeks, Monday first: one array of seven per
 * week, `null` where a week runs past either end. This is what lets two
 * members' grids line up column for column.
 */
export function seasonWeeks(dates: string[]): (string | null)[][] {
  if (dates.length === 0) return []
  // getUTCDay: 0 = Sunday. Monday-first index: 0..6.
  const lead = (new Date(utcDay(dates[0]!)).getUTCDay() + 6) % 7
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...dates]
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: (string | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}
