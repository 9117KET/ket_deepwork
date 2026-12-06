import { describe, expect, it } from 'vitest'
import { dayLabel, formatDuration, formatTimeOfDay, groupByDay, localIsoDay, previousIsoDay } from './journalDays'

// Local-time constructors, so the tests hold in any timezone the runner is in.
const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime()

describe('localIsoDay', () => {
  it('splits at local midnight', () => {
    expect(localIsoDay(at(2026, 12, 5, 23, 59))).toBe('2026-12-05')
    expect(localIsoDay(at(2026, 12, 6, 0, 1))).toBe('2026-12-06')
  })

  it('previous day crosses months and years by the calendar', () => {
    expect(previousIsoDay('2026-12-01')).toBe('2026-11-30')
    expect(previousIsoDay('2027-01-01')).toBe('2026-12-31')
    expect(previousIsoDay('2028-03-01')).toBe('2028-02-29')
  })
})

describe('groupByDay', () => {
  const lateSat = { id: 'a', date: localIsoDay(at(2026, 12, 5, 23, 59)), recordedAt: at(2026, 12, 5, 23, 59) }
  const earlySun = { id: 'b', date: localIsoDay(at(2026, 12, 6, 0, 1)), recordedAt: at(2026, 12, 6, 0, 1) }
  const sunNoon = { id: 'c', date: '2026-12-06', recordedAt: at(2026, 12, 6, 12, 0) }
  const lastWeek = { id: 'd', date: '2026-11-28', recordedAt: at(2026, 11, 28, 9, 30) }

  it('puts two entries two minutes apart across midnight on two days, newest day first', () => {
    const groups = groupByDay([lateSat, earlySun], '2026-12-06')
    expect(groups.map((g) => [g.date, g.label, g.entries.map((e) => e.id)])).toEqual([
      ['2026-12-06', 'Today', ['b']],
      ['2026-12-05', 'Yesterday', ['a']],
    ])
  })

  it('orders entries newest first within a day, whatever order they arrive in', () => {
    const groups = groupByDay([earlySun, lastWeek, sunNoon, lateSat], '2026-12-06')
    expect(groups.map((g) => g.date)).toEqual(['2026-12-06', '2026-12-05', '2026-11-28'])
    expect(groups[0]!.entries.map((e) => e.id)).toEqual(['c', 'b'])
    expect(groups[2]!.label).toBe('Sat 28 Nov')
  })

  it('groups by the date the device gave, not by the reader’s clock', () => {
    // Recorded at 23:30 on the 5th where it was said; read later from anywhere.
    const entry = { id: 'e', date: '2026-12-05', recordedAt: Date.UTC(2026, 11, 6, 3, 30) }
    expect(groupByDay([entry], '2026-12-07')[0]!.date).toBe('2026-12-05')
  })

  it('is empty for no entries', () => {
    expect(groupByDay([], '2026-12-06')).toEqual([])
  })
})

describe('dayLabel', () => {
  it('Today, Yesterday, then a short date, with the year only when it differs', () => {
    expect(dayLabel('2026-12-05', '2026-12-05')).toBe('Today')
    expect(dayLabel('2026-12-04', '2026-12-05')).toBe('Yesterday')
    expect(dayLabel('2026-12-03', '2026-12-05')).toBe('Thu 3 Dec')
    expect(dayLabel('2025-12-31', '2026-01-01')).toBe('Yesterday')
    expect(dayLabel('2025-12-30', '2026-01-01')).toBe('Tue 30 Dec 2025')
  })
})

describe('formatDuration and formatTimeOfDay', () => {
  it('"2 min 05 s", and seconds alone under a minute', () => {
    expect(formatDuration(125)).toBe('2 min 05 s')
    expect(formatDuration(600)).toBe('10 min 00 s')
    expect(formatDuration(45)).toBe('45 s')
    expect(formatDuration(0)).toBe('0 s')
    expect(formatDuration(59.6)).toBe('1 min 00 s')
  })

  it('local 24-hour time', () => {
    expect(formatTimeOfDay(at(2026, 12, 5, 14, 32))).toBe('14:32')
    expect(formatTimeOfDay(at(2026, 12, 5, 7, 5))).toBe('07:05')
  })
})
