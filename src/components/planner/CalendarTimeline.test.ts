import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarTimeline } from './CalendarTimeline'
import type { CalendarEvent } from '../../services/calendarSyncService'

const at = (hhmm: string) => `2026-12-10T${hhmm}:00.000Z`
const ev = (id: string, start: string, end: string): CalendarEvent => ({ id, title: `Event ${id}`, allDay: false, start: at(start), end: at(end), htmlLink: null, taskId: null })
const DAY = [ev('a', '08:00', '09:00'), ev('b', '11:00', '12:00'), ev('c', '13:00', '14:00'), ev('d', '15:00', '16:00'), ev('e', '17:00', '18:00')]
const html = (now: string, events = DAY) =>
  renderToStaticMarkup(createElement(CalendarTimeline, { status: 'ready' as const, events, isToday: true, now: Date.parse(at(now)) }))

describe('CalendarTimeline, folded to now and next', () => {
  it('prints three rows (now and the next two) and folds the rest into one button', () => {
    const out = html('11:30')
    expect(out.match(/<li/g)).toHaveLength(3)
    expect(out).toContain('Event b')
    expect(out).toContain('Event d')
    expect(out).not.toContain('Event a')
    expect(out).not.toContain('Event e')
    expect(out).toContain('Now')
    expect(out).toContain('Show whole day (2 more)')
    expect(out).toContain('aria-expanded="false"')
  })

  it('has no button when the day fits', () => {
    const out = html('07:00', DAY.slice(0, 3))
    expect(out).not.toContain('Show whole day')
  })

  it('after the last event says so and still offers the day', () => {
    const out = html('19:00')
    expect(out).toContain('Nothing else on the calendar today.')
    expect(out).toContain('Show whole day (5 more)')
  })
})

describe('CalendarTimeline on the Calendar page (wholeDay)', () => {
  const whole = (now: string, events = DAY) =>
    renderToStaticMarkup(
      createElement(CalendarTimeline, { status: 'ready' as const, events, isToday: true, now: Date.parse(at(now)), wholeDay: true, title: 'Today' }),
    )

  it('lists every event and has no toggle', () => {
    const out = whole('11:30')
    expect(out.match(/<li/g)).toHaveLength(5)
    expect(out).toContain('Event a')
    expect(out).toContain('Event e')
    expect(out).not.toContain('Show whole day')
    expect(out).not.toContain('aria-expanded')
  })

  it('is named by its title, not "Calendar"', () => {
    const out = whole('11:30')
    expect(out).toContain('aria-label="Today"')
    expect(out).toContain('>Today</h2>')
  })

  it('after the last event shows the past day rather than "nothing else"', () => {
    const out = whole('19:00')
    expect(out.match(/<li/g)).toHaveLength(5)
    expect(out).not.toContain('Nothing else on the calendar today.')
  })
})
