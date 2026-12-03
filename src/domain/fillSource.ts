/**
 * domain/fillSource.ts
 *
 * Which earlier day an empty day is offered to be filled from.
 *
 * Weeks repeat more than days do: a Saturday looks like last Saturday, not
 * like Friday. So the order is:
 *
 *  1. the same weekday last week;
 *  2. yesterday;
 *  3. when neither has anything to bring, the most recent earlier day that
 *     does, however far back. Someone who last planned on Tuesday still gets
 *     an offer on Friday.
 *
 * When both 1 and 2 have something, both are offered, the weekday first.
 * Rule 3 is only a fallback, so there are never more than two buttons.
 *
 * A day "has something" when `hasNew(date)` says a fill from it would add at
 * least one task. A day whose tasks are all here already is skipped, never
 * offered: the tap would do nothing.
 */

import { addDays } from './dateUtils'

export type FillSourceKind = 'weekday' | 'yesterday' | 'last'

export interface FillSource {
  kind: FillSourceKind
  /** The day to copy from. */
  date: string
}

/**
 * How many weeks back the same weekday is looked for. One: "last Monday" is a
 * template for this Monday, a Monday three weeks ago is just an old day, and
 * offering it would hide a day from two days ago behind it.
 */
export const WEEKDAY_LOOKBACK_WEEKS = 1

/**
 * The fills to offer for `selectedDay`, best first; empty when there is none.
 * `datesWithTasks` is every day that holds a task (any order).
 */
export function pickFillSources(
  selectedDay: string,
  datesWithTasks: readonly string[],
  hasNew: (date: string) => boolean,
): FillSource[] {
  const sources: FillSource[] = []

  for (let week = 1; week <= WEEKDAY_LOOKBACK_WEEKS; week += 1) {
    const date = addDays(selectedDay, -7 * week)
    if (hasNew(date)) {
      sources.push({ kind: 'weekday', date })
      break
    }
  }

  const yesterday = addDays(selectedDay, -1)
  if (hasNew(yesterday)) sources.push({ kind: 'yesterday', date: yesterday })

  if (sources.length > 0) return sources

  const earlier = datesWithTasks.filter((date) => date < selectedDay).sort().reverse()
  for (const date of earlier) {
    if (hasNew(date)) return [{ kind: 'last', date }]
  }
  return []
}

function parts(isoDay: string): Date {
  const [year, month, day] = isoDay.split('-').map(Number)
  return new Date(year!, month! - 1, day!)
}

/**
 * What the button and its Undo toast say: "Fill from last Monday", "Fill from
 * yesterday", "Fill from Tue 1 Dec" (the fallback).
 */
export function fillSourceLabels(
  source: FillSource,
  selectedDay: string,
  locale?: string,
): { label: string; undoLabel: string } {
  const date = parts(source.date)
  const weekdayLong = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(date)
  const dayMonth = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(date)
  let from: string
  if (source.kind === 'yesterday') from = 'yesterday'
  else if (source.kind === 'weekday') {
    from = source.date === addDays(selectedDay, -7) ? `last ${weekdayLong}` : `${weekdayLong} ${dayMonth}`
  } else {
    const weekdayShort = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date)
    from = `${weekdayShort} ${dayMonth}`
  }
  return { label: `Fill from ${from}`, undoLabel: `Copied from ${from}` }
}
