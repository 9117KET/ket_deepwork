/**
 * domain/calendarWindow.ts
 *
 * Which of a day's calendar events the timeline shows without a tap, when it
 * is folded (the Calendar page lists the whole day instead). The card
 * answers "what is on now, and what comes next": the event on now (or the
 * next one) and the two after it. Everything that has ended is `earlier`,
 * everything past the three is `later`; both stay one tap away. As the clock
 * moves the window moves with it, because `now` is the minute tick.
 *
 * On any other day there is no "now", so the window is the day's first three.
 * Pure; the component owns the tap.
 */

import type { CalendarEvent } from '../services/calendarSyncService'

/** How many timed events show before the rest folds away (owner, 10 Dec 2026). */
export const CALENDAR_WINDOW = 3

const DAY_MS = 24 * 3_600_000

export interface CalendarWindow {
  /** All-day events and timed spans of a day or more: chips, never rows. */
  allDay: CalendarEvent[]
  /** Ended today, oldest first. */
  earlier: CalendarEvent[]
  /** On now or next, at most `CALENDAR_WINDOW`. */
  shown: CalendarEvent[]
  /** After the window. */
  later: CalendarEvent[]
}

export function calendarWindow(events: CalendarEvent[], isToday: boolean, now: number, size = CALENDAR_WINDOW): CalendarWindow {
  // A timed event lasting a day or more (a trip entered with times) reads as
  // a chip like an all-day one, not as a "Now" row that never ends.
  const isSpan = (e: CalendarEvent) => !e.allDay && !!e.start && !!e.end && Date.parse(e.end) - Date.parse(e.start) >= DAY_MS
  const timed = events
    .filter((e) => !e.allDay && e.start && e.end && !isSpan(e))
    .sort((a, b) => Date.parse(a.start!) - Date.parse(b.start!))
  const ended = (e: CalendarEvent) => isToday && Date.parse(e.end!) <= now
  const ahead = timed.filter((e) => !ended(e))
  return {
    allDay: events.filter((e) => e.allDay || isSpan(e)),
    earlier: timed.filter(ended),
    shown: ahead.slice(0, size),
    later: ahead.slice(size),
  }
}
