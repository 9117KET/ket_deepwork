/**
 * domain/challengeList.ts
 *
 * Pure helpers for showing many challenges at once: the order of the list,
 * the two state marks on a row, what you still owe today, the sentence for a
 * season that has ended or been warned, and the Today pill. No React, no
 * Convex. Every string the challenge screens say about state is built here,
 * so the list, the dashboard and Today cannot drift apart.
 */

import type { ChallengeProgress, DayCellState } from './challenge'
import { dayCounts, showedUp, type SummaryCounts } from '../../convex/_shared/challengeDayRule'
import type { DaysLeftHeadline } from './challengeCountdown'

export type EndedReason = 'creatorLeft' | 'allLeft' | 'inactive' | 'seasonOver' | 'manual'

/** The fields of a challenge these helpers read; the server's `ChallengeView` satisfies it. */
export interface ChallengeListItem {
  status: 'active' | 'ended'
  createdAt: number
  endDate: string
  endedReason: EndedReason | null
  endedAt: number | null
  isCreator: boolean
  /** `memberKey` and `displayName` name the warned member (servers from 11 Nov 2026 on). The viewer's own warning first. */
  warning: ChallengeWarningView | null
  /** Every member warned now, join order (servers from 9 Dec 2026 on; older ones send only `warning`). */
  warnings?: ChallengeWarningView[]
}

export interface ChallengeWarningView {
  forMe: boolean
  missedSince: string
  issuedAt: number
  memberKey?: string
  displayName?: string
}

/** Every warning standing on a challenge: `warnings`, or the single `warning` from an older server. */
export function warningsOf(challenge: Pick<ChallengeListItem, 'warning' | 'warnings'>): ChallengeWarningView[] {
  if (challenge.warnings) return challenge.warnings
  return challenge.warning ? [challenge.warning] : []
}

/** A day's two acts and its summary, as either member's row carries them. */
export interface DayActs {
  planSetAt?: number | null
  checkinAt?: number | null
  summary?: SummaryCounts | null
}

const DAY_MS = 86_400_000

function utcDay(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y!, m! - 1, d!)
}

/** Active first, then ended; newest first within each. Returns a new array. */
export function sortChallenges<T extends { challenge: Pick<ChallengeListItem, 'status' | 'createdAt'> }>(entries: T[]): T[] {
  const rank = (e: T) => (e.challenge.status === 'active' ? 0 : 1)
  return [...entries].sort((a, b) => rank(a) - rank(b) || b.challenge.createdAt - a.challenge.createdAt)
}

export type DayStage = 'none' | 'locked' | 'checkedIn'

/** How far a member's day has got: nothing yet, plan locked, or checked in. */
export function dayStage(day: DayActs | null | undefined): DayStage {
  if (day?.checkinAt) return 'checkedIn'
  if (day?.planSetAt) return 'locked'
  return 'none'
}

/**
 * One member's mark on a list row: ✓ once their day counts (they showed up
 * and it holds a task), – while it does not, and a label that says which, so
 * the glyph never carries the meaning alone. A day stamped on an empty list
 * (the old rules allowed it) says so and stays a –.
 */
export function stateMark(day: DayActs | null | undefined): { glyph: '✓' | '–'; label: string; done: boolean } {
  if (dayCounts(day)) return { glyph: '✓', label: dayStage(day) === 'checkedIn' ? 'checked in' : 'plan locked', done: true }
  if (showedUp(day)) return { glyph: '–', label: 'no tasks written', done: false }
  return { glyph: '–', label: 'nothing yet', done: false }
}

export type OwedAct = 'lock' | 'none'

/**
 * What you owe a challenge today: the plan, until you have shown up. The
 * check-in is optional and never owed.
 */
export function owedAct(mine: DayActs | null | undefined): OwedAct {
  return showedUp(mine) ? 'none' : 'lock'
}

/** The words for what you owe, as a row on Today says it. */
export function owedLabel(act: OwedAct): string {
  return act === 'lock' ? 'you owe a plan' : 'you are done for today'
}

/** The one sentence that says what a full day is, wherever it is explained. */
export const FULL_DAY_SENTENCE = 'A full day is a locked plan with at least one task. The check-in is optional.'

/** Why Lock in and Check in are unavailable on an empty day; the server refuses by the same rule. */
export const NEEDS_TASK_HINT = 'Add a task to today first.'

/**
 * Who stands beside you on a Today row: the partner and their mark once
 * someone has joined, "Just you" on a challenge started alone, and
 * "Waiting for a partner" on a two-person challenge nobody has joined yet.
 */
export function partnerWho(args: { solo: boolean; partnerName: string | null; partnerDay: DayActs | null | undefined }): string {
  if (args.partnerName) {
    const mark = stateMark(args.partnerDay)
    return `${args.partnerName} ${mark.glyph} ${mark.label}`
  }
  return args.solo ? 'Just you' : 'Waiting for a partner'
}

/** The days-left headline as one phrase: "70 days left", "1 day left", "Last day". */
export function headlinePhrase(headline: DaysLeftHeadline): string {
  return headline.number === null ? headline.label : `${headline.number} ${headline.label}`
}

/** The server's limits on a new challenge (convex/challenges.ts `createChallenge`). */
export const MAX_SPAN_DAYS = 366
export const CHECKIN_REMINDERS_FROM = '21:30'

export type SeasonField = 'end' | 'plan' | 'checkin'

export interface SeasonFieldError {
  field: SeasonField
  message: string
}

/** The Edit dates sheet also has a Starts field that can be the one at fault. */
export type SeasonDateField = SeasonField | 'start'

export interface SeasonDateFieldError {
  field: SeasonDateField
  message: string
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * The dates of a season, checked the way the server checks them (format and
 * order, at most a year). Only what the client can know: whether a recorded
 * day blocks a new start is the server's sentence. A blank or malformed date
 * names its own field, so the error and the focus land on it.
 */
export function seasonDatesError(args: { startDate: string; endDate: string }): SeasonDateFieldError | null {
  const { startDate, endDate } = args
  if (!ISO_DATE.test(startDate)) return { field: 'start', message: 'Pick a start date.' }
  if (!ISO_DATE.test(endDate)) return { field: 'end', message: 'Pick an end date.' }
  if (endDate < startDate) return { field: 'end', message: 'The end date has to be on or after the start date.' }
  if (daysFrom(startDate, endDate) + 1 > MAX_SPAN_DAYS) return { field: 'end', message: 'A challenge can run for at most a year (366 days).' }
  return null
}

/** The two deadlines, "HH:MM", which compare correctly as strings. */
export function seasonDeadlinesError(args: { planDeadline: string; checkinDeadline: string }): SeasonFieldError | null {
  const { planDeadline, checkinDeadline } = args
  if (!/^\d{2}:\d{2}$/.test(planDeadline) || planDeadline >= CHECKIN_REMINDERS_FROM) {
    return { field: 'plan', message: `The plan deadline has to be before ${CHECKIN_REMINDERS_FROM}.` }
  }
  if (!/^\d{2}:\d{2}$/.test(checkinDeadline) || checkinDeadline <= CHECKIN_REMINDERS_FROM) {
    return { field: 'checkin', message: `The check-in deadline has to be after ${CHECKIN_REMINDERS_FROM}, when its reminders start.` }
  }
  return null
}

/**
 * Step 1 of the create form (and the Edit dates sheet), checked the way the
 * server checks it, so a refusal is shown next to its field before it is
 * sent. Dates first, then deadlines.
 */
export function seasonStepError(args: { startDate: string; endDate: string; planDeadline: string; checkinDeadline: string }): SeasonFieldError | null {
  const dates = seasonDatesError(args)
  // The create form shows every date problem under Ends, beside its one date error slot.
  if (dates) return { field: dates.field === 'start' ? 'end' : dates.field, message: dates.message }
  return seasonDeadlinesError(args)
}

/** A season-grid state in words, for screen readers and the key. */
export const DAY_STATE_LABEL: Record<DayCellState, string> = {
  full: 'full day',
  noTasks: 'no tasks written',
  none: 'missed',
  future: 'not yet',
}

/** "3 Nov", in the viewer's locale, from an instant. */
export function formatDayOfInstant(ms: number, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(ms))
}

/**
 * One sentence for a season that has ended, from why and when. `partnerName`
 * is the other member, for "Kin left"; the creator is the one who left when
 * the reason is `creatorLeft`, so it is "you" when the viewer created it.
 */
export function endedSentence(challenge: Pick<ChallengeListItem, 'endedReason' | 'endedAt' | 'endDate' | 'isCreator'>, partnerName: string | null, locale?: string): string {
  const when = challenge.endedAt != null ? formatDayOfInstant(challenge.endedAt, locale) : null
  const on = when ? ` ${when}` : ''
  switch (challenge.endedReason) {
    case 'creatorLeft':
      return `Ended${on} · ${challenge.isCreator ? 'you left' : `${partnerName ?? 'your partner'} left`}`
    case 'allLeft':
      return `Ended${on} · everyone left`
    case 'inactive':
      return `Closed${on} after several days without a lock-in or check-in`
    case 'manual':
      return 'Ended by hand'
    case 'seasonOver':
    default:
      return 'Season over'
  }
}

/** Whole days from `fromIso` to `toIso`. */
export function daysFrom(fromIso: string, toIso: string): number {
  return Math.round((utcDay(toIso) - utcDay(fromIso)) / DAY_MS)
}

/**
 * The warning sentence for one warned member. `todayIso` is the viewer's
 * date; the quiet run is counted from `missedSince` up to yesterday, at
 * least one day. One quiet day warns, three in a row drop the member (a
 * member alone in the challenge closes it) at the plan deadline of the day
 * after the third, so after one day there are two days left to act, after
 * two there is one, and on the third the plan deadline (`planDeadline`,
 * "HH:MM") is the last moment. The warned member is named by the warning
 * itself when the server says who; else `partnerName`. `memberCount` is the
 * active members, the viewer included.
 */
export function warningSentence(
  warning: ChallengeWarningView,
  partnerName: string | null,
  todayIso: string,
  memberCount: number = 2,
  planDeadline?: string,
): string {
  const days = Math.max(1, daysFrom(warning.missedSince, todayIso))
  const closes = memberCount < 2
  const by = planDeadline ? `before ${planDeadline}` : 'now'
  if (warning.forMe) {
    const stake = closes ? 'to keep it open' : 'to stay in'
    if (days === 1) return `No lock-in or check-in from you yesterday. Lock in or check in today or tomorrow ${stake}.`
    if (days === 2) return `No lock-in or check-in from you for 2 days. Lock in or check in today ${stake}.`
    return `No lock-in or check-in from you for ${days} days. Lock in or check in ${by} ${stake}.`
  }
  const name = warning.displayName || partnerName || 'your partner'
  if (days === 1) return `No lock-in or check-in from ${name} yesterday. ${name} drops out after two more quiet days.`
  if (days === 2) return `No lock-in or check-in from ${name} for 2 days. ${name} drops out tomorrow unless they lock in or check in today.`
  return `No lock-in or check-in from ${name} for ${days} days. ${name} drops out ${planDeadline ? `at ${planDeadline} today` : 'today'} unless they lock in or check in.`
}

/**
 * The pill in the day header: the day count with one running challenge,
 * the number of challenges with more, nothing with none. Only challenges
 * whose span holds today count as running.
 */
export function challengePillLabel(running: Pick<ChallengeProgress, 'dayNumber' | 'totalDays' | 'daysLeft' | 'phase'>[]): string | undefined {
  const inSpan = running.filter((p) => p.phase === 'active')
  if (inSpan.length === 0) return undefined
  if (inSpan.length === 1) {
    const p = inSpan[0]!
    return `Day ${p.dayNumber}/${p.totalDays} · ${p.daysLeft} left`
  }
  return `${inSpan.length} challenges`
}
