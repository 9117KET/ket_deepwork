import { describe, expect, it } from 'vitest'
import { calendarWindow, CALENDAR_WINDOW } from './calendarWindow'
import type { CalendarEvent } from '../services/calendarSyncService'

const at = (hhmm: string) => `2026-12-10T${hhmm}:00.000Z`
const ev = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, title: id, allDay: false, start: at(start), end: at(end), htmlLink: null, taskId: null, ...extra,
})
const ids = (es: CalendarEvent[]) => es.map((e) => e.id)
const NOW = Date.parse(at('11:30'))

const DAY = [
  ev('e8', '08:00', '09:00'),
  ev('e10', '10:00', '11:00'),
  ev('e11', '11:00', '12:00'), // on now
  ev('e13', '13:00', '14:00'),
  ev('e15', '15:00', '16:00'),
  ev('e17', '17:00', '18:00'),
]

describe('calendarWindow', () => {
  it('shows three: what is on now and the two after it', () => {
    const w = calendarWindow(DAY, true, NOW)
    expect(CALENDAR_WINDOW).toBe(3)
    expect(ids(w.shown)).toEqual(['e11', 'e13', 'e15'])
    expect(ids(w.earlier)).toEqual(['e8', 'e10'])
    expect(ids(w.later)).toEqual(['e17'])
  })

  it('rolls forward as time passes', () => {
    const w = calendarWindow(DAY, true, Date.parse(at('14:05')))
    expect(ids(w.shown)).toEqual(['e15', 'e17'])
    expect(ids(w.earlier)).toEqual(['e8', 'e10', 'e11', 'e13'])
    expect(w.later).toEqual([])
  })

  it('between events, the next one leads', () => {
    expect(ids(calendarWindow(DAY, true, Date.parse(at('12:30'))).shown)).toEqual(['e13', 'e15', 'e17'])
  })

  it('after the last event nothing is shown and everything is earlier', () => {
    const w = calendarWindow(DAY, true, Date.parse(at('19:00')))
    expect(w.shown).toEqual([])
    expect(w.earlier).toHaveLength(6)
  })

  it('another day shows its first three; nothing counts as earlier', () => {
    const w = calendarWindow(DAY, false, NOW)
    expect(ids(w.shown)).toEqual(['e8', 'e10', 'e11'])
    expect(w.earlier).toEqual([])
    expect(ids(w.later)).toEqual(['e13', 'e15', 'e17'])
  })

  it('all-day events and spans of a day or more are chips, never rows', () => {
    const w = calendarWindow(
      [ev('trip', '00:00', '23:59', { start: '2026-12-09T08:00:00.000Z', end: '2026-12-11T08:00:00.000Z' }), { ...ev('holiday', '00:00', '00:00'), allDay: true, start: null, end: null }, ...DAY],
      true,
      NOW,
    )
    expect(ids(w.allDay)).toEqual(['trip', 'holiday'])
    expect(ids(w.shown)).toEqual(['e11', 'e13', 'e15'])
  })

  it('orders by start even when the calendar sends them out of order', () => {
    const w = calendarWindow([DAY[4], DAY[2], DAY[3], DAY[5]], true, NOW)
    expect(ids(w.shown)).toEqual(['e11', 'e13', 'e15'])
  })
})
