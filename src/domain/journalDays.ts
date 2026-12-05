/**
 * domain/journalDays.ts
 *
 * How the journal reads by day: entries grouped by the local day they were
 * recorded on, newest first, under "Today", "Yesterday" or a date; a
 * recording's length as "2 min 05 s" and its time as "14:32".
 *
 * An entry carries `date`, the local ISO day the device gave when it was
 * recorded, so a walk at 23:58 in Berlin stays on that day wherever the
 * journal is read later. `localIsoDay` is how the device makes that date.
 */

export interface DatedEntry {
  date: string
  recordedAt: number
}

export interface JournalDayGroup<E extends DatedEntry> {
  date: string
  label: string
  entries: E[]
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** The device's local calendar day for an instant, as `YYYY-MM-DD`. */
export function localIsoDay(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** The calendar day before `iso`, by the calendar (not by subtracting 24h). */
export function previousIsoDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const prev = new Date(y!, m! - 1, d! - 1)
  return `${prev.getFullYear()}-${pad2(prev.getMonth() + 1)}-${pad2(prev.getDate())}`
}

/** Parts of an ISO day in English: the export's front matter and the day labels. */
export function isoDayParts(iso: string): { year: number; month: string; monthShort: string; day: number; weekday: string; weekdayShort: string } {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y!, m! - 1, d!)
  const month = MONTHS[date.getMonth()]!
  const weekday = WEEKDAYS[date.getDay()]!
  return { year: date.getFullYear(), month, monthShort: month.slice(0, 3), day: date.getDate(), weekday, weekdayShort: weekday.slice(0, 3) }
}

/** "Today", "Yesterday", "Wed 3 Dec", or "Wed 3 Dec 2025" outside this year. */
export function dayLabel(iso: string, todayIso: string): string {
  if (iso === todayIso) return 'Today'
  if (iso === previousIsoDay(todayIso)) return 'Yesterday'
  const p = isoDayParts(iso)
  const base = `${p.weekdayShort} ${p.day} ${p.monthShort}`
  return p.year === Number(todayIso.slice(0, 4)) ? base : `${base} ${p.year}`
}

/** Entries grouped by their local day, newest day first and newest entry first within it. */
export function groupByDay<E extends DatedEntry>(entries: readonly E[], todayIso: string): JournalDayGroup<E>[] {
  const byDate = new Map<string, E[]>()
  for (const entry of entries) {
    const list = byDate.get(entry.date)
    if (list) list.push(entry)
    else byDate.set(entry.date, [entry])
  }
  return Array.from(byDate, ([date, list]) => ({
    date,
    label: dayLabel(date, todayIso),
    entries: [...list].sort((a, b) => b.recordedAt - a.recordedAt),
  })).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

/** "2 min 05 s", or "45 s" under a minute. */
export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec))
  if (s < 60) return `${s} s`
  return `${Math.floor(s / 60)} min ${pad2(s % 60)} s`
}

/** "14:32", local, 24-hour. */
export function formatTimeOfDay(ms: number): string {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
