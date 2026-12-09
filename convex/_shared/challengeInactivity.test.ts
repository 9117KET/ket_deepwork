import { describe, expect, test } from 'vitest'
import { CLOSE_AFTER_DAYS, WARN_AFTER_DAYS, countableDates, inactivityDecision, inactivityFrom, inactivityJudgeable, missedRun, warningMissedSince } from './challengeInactivity'

describe('countableDates', () => {
  test('the last n full days before today, oldest first; today never counts', () => {
    expect(countableDates('2026-10-01', '2026-10-01', '2026-10-25', 4)).toEqual([
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
      '2026-10-24',
    ])
    expect(countableDates('2026-10-01', '2026-10-01', '2026-10-25', 4)).not.toContain('2026-10-25')
  })

  test('days before the join date or the start do not count', () => {
    expect(countableDates('2026-10-23', '2026-10-01', '2026-10-25', 4)).toEqual(['2026-10-23', '2026-10-24'])
    expect(countableDates('2026-09-01', '2026-10-24', '2026-10-25', 4)).toEqual(['2026-10-24'])
    expect(countableDates('2026-10-25', '2026-10-01', '2026-10-25', 4)).toEqual([])
  })

  test('crosses a month end', () => {
    expect(countableDates('2026-01-01', '2026-01-01', '2026-11-02', 3)).toEqual(['2026-10-30', '2026-10-31', '2026-11-01'])
  })
})

describe('missedRun', () => {
  const dates = ['2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24']

  test('a missing row and an empty row are both missed', () => {
    expect(missedRun([], dates)).toBe(4)
    expect(missedRun([{ date: '2026-10-22' }, { date: '2026-10-24', planSetAt: null, checkinAt: null }], dates)).toBe(4)
  })

  test('the run ends at the newest date and stops at the first act', () => {
    expect(missedRun([{ date: '2026-10-21', planSetAt: 1 }], dates)).toBe(3)
    expect(missedRun([{ date: '2026-10-22', checkinAt: 1 }], dates)).toBe(2)
    expect(missedRun([{ date: '2026-10-24', planSetAt: 1 }], dates)).toBe(0)
  })

  test('days that do not count are not missed', () => {
    // Joined on the 23rd: only two countable days, so the run cannot reach three.
    expect(missedRun([], countableDates('2026-10-23', '2026-10-01', '2026-10-25', 4))).toBe(2)
  })
})

describe('the rule: warn after 1, drop after 3 (owner, 7 Dec 2026)', () => {
  test('the numbers', () => {
    expect(WARN_AFTER_DAYS).toBe(1)
    expect(CLOSE_AFTER_DAYS).toBe(3)
  })
})

describe('inactivityDecision', () => {
  test('warn at one missed day with no warning on file; nothing at zero', () => {
    expect(inactivityDecision({ missed: 1, warning: null })).toBe('warn')
    expect(inactivityDecision({ missed: 3, warning: undefined })).toBe('warn')
    expect(inactivityDecision({ missed: 0, warning: null })).toBeNull()
  })

  test('warned on the 21st: holds at two, closes at three once two days have passed', () => {
    const warning = { missedSince: '2026-10-21' }
    expect(inactivityDecision({ missed: 2, warning, lastDate: '2026-10-22' })).toBeNull()
    expect(inactivityDecision({ missed: 3, warning, lastDate: '2026-10-23' })).toBe('close')
    expect(inactivityDecision({ missed: 3, warning })).toBe('close')
  })

  test('warned on first sight of a long run (missedSince is yesterday): two more days before a close', () => {
    const warning = { missedSince: '2026-10-24' }
    expect(inactivityDecision({ missed: 4, warning, lastDate: '2026-10-24' })).toBeNull()
    expect(inactivityDecision({ missed: 5, warning, lastDate: '2026-10-25' })).toBeNull()
    expect(inactivityDecision({ missed: 6, warning, lastDate: '2026-10-26' })).toBe('close')
  })

  test('clear when the latest day has an act', () => {
    expect(inactivityDecision({ missed: 0, warning: { missedSince: '2026-10-21' } })).toBe('clear')
  })
})

describe('warningMissedSince', () => {
  test('the newest countable date: the one missed day the warning counts', () => {
    expect(warningMissedSince(['2026-10-22', '2026-10-23', '2026-10-24'])).toBe('2026-10-24')
    expect(warningMissedSince(['2026-10-24'])).toBe('2026-10-24')
  })
})

describe('inactivityFrom', () => {
  test('the join day never counts; a member who joined before the start is judged from the start', () => {
    expect(inactivityFrom('2026-10-18', undefined)).toBe('2026-10-19')
    // Joined on the 18th, sweep just after midnight on the 19th: nothing counts yet.
    expect(countableDates(inactivityFrom('2026-10-18', undefined), '2026-10-01', '2026-10-19', CLOSE_AFTER_DAYS)).toEqual([])
    expect(countableDates(inactivityFrom('2026-09-20', undefined), '2026-10-01', '2026-10-02', CLOSE_AFTER_DAYS)).toEqual(['2026-10-01'])
  })
})

describe('inactivityJudgeable', () => {
  test('not before the plan deadline, not on a day with an act', () => {
    expect(inactivityJudgeable({ localMinutes: 9 * 60 + 59, planDeadline: '10:00', actedToday: false })).toBe(false)
    expect(inactivityJudgeable({ localMinutes: 10 * 60, planDeadline: '10:00', actedToday: false })).toBe(true)
    expect(inactivityJudgeable({ localMinutes: 23 * 60, planDeadline: '10:00', actedToday: true })).toBe(false)
  })
})
