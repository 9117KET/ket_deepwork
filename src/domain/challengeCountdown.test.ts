import { afterEach, describe, expect, it, vi } from 'vitest'
import { challengeProgress, type ChallengeSpan } from './challenge'
import {
  countdownLine,
  countdownState,
  daysLeftHeadline,
  formatCountdown,
  formatCountdownCoarse,
  localDeadlineMs,
  type CountdownState,
} from './challengeCountdown'

const TODAY = '2026-11-05'
const deadlines = { planDeadline: '10:00', checkinDeadline: '23:59' }
const at = (hh: number, mm: number, ss = 0) => new Date(2026, 10, 5, hh, mm, ss, 0).getTime()
const PLAN_AT = at(10, 0)

function state(nowMs: number, over: Partial<Parameters<typeof countdownState>[0]> = {}): CountdownState {
  return countdownState({
    nowMs,
    todayIso: TODAY,
    ...deadlines,
    planSetAt: null,
    checkinAt: null,
    running: true,
    ...over,
  })
}

describe('localDeadlineMs', () => {
  it('is device local time, never UTC', () => {
    expect(localDeadlineMs('2026-11-05', '10:00')).toBe(new Date(2026, 10, 5, 10, 0).getTime())
    expect(localDeadlineMs('2026-03-29', '23:59')).toBe(new Date(2026, 2, 29, 23, 59).getTime())
  })

  it('flips lock to late at exactly the plan deadline', () => {
    const planAt = localDeadlineMs('2026-11-05', '10:00')
    expect(state(planAt - 1)).toEqual({ kind: 'lock', deadlineMs: planAt, msLeft: 1 })
    expect(state(planAt)).toEqual({ kind: 'late' })
  })
})

describe('countdownState', () => {
  it('is idle when the challenge is not running today, whatever else holds', () => {
    expect(state(at(9, 0), { running: false })).toEqual({ kind: 'idle' })
    expect(state(at(9, 0), { running: false, checkinAt: 1 })).toEqual({ kind: 'idle' })
  })

  it('is done once the member has shown up: locked in, checked in, or both', () => {
    expect(state(at(9, 0), { checkinAt: at(8, 0) })).toEqual({ kind: 'done' })
    expect(state(at(9, 0), { planSetAt: at(8, 30) })).toEqual({ kind: 'done' })
    expect(state(at(23, 59, 30), { planSetAt: at(8, 0), checkinAt: at(23, 0) })).toEqual({ kind: 'done' })
  })

  it('counts down to the plan deadline while no plan is locked', () => {
    expect(state(at(9, 0))).toEqual({ kind: 'lock', deadlineMs: PLAN_AT, msLeft: 3_600_000 })
  })

  it('is late from the plan deadline until midnight while nothing is locked; nothing counts down to a check-in', () => {
    expect(state(at(12, 0))).toEqual({ kind: 'late' })
    expect(state(at(23, 59, 59))).toEqual({ kind: 'late' })
  })
})

describe('formatCountdown', () => {
  it('formats h:mm:ss with hours unpadded, floored to the second', () => {
    expect(formatCountdown(8_073_000)).toBe('2:14:33')
    expect(formatCountdown(873_000)).toBe('0:14:33')
    expect(formatCountdown(59_999)).toBe('0:00:59')
    expect(formatCountdown(36_000_000)).toBe('10:00:00')
    expect(formatCountdown(999)).toBe('0:00:00')
  })

  it('is 0:00:00 at or past zero', () => {
    expect(formatCountdown(0)).toBe('0:00:00')
    expect(formatCountdown(-5_000)).toBe('0:00:00')
  })
})

describe('formatCountdownCoarse', () => {
  it('formats hours and minutes, floored to the minute', () => {
    expect(formatCountdownCoarse(8_073_000)).toBe('2h 14m left')
    expect(formatCountdownCoarse(7_200_000)).toBe('2h left')
    expect(formatCountdownCoarse(7_259_999)).toBe('2h left')
    expect(formatCountdownCoarse(3_600_000)).toBe('1h left')
  })

  it('formats minutes under an hour', () => {
    expect(formatCountdownCoarse(3_599_999)).toBe('59m left')
    expect(formatCountdownCoarse(873_000)).toBe('14m left')
    expect(formatCountdownCoarse(60_000)).toBe('1m left')
  })

  it('says under a minute, then 0m', () => {
    expect(formatCountdownCoarse(59_999)).toBe('under a minute left')
    expect(formatCountdownCoarse(1)).toBe('under a minute left')
    expect(formatCountdownCoarse(0)).toBe('0m left')
    expect(formatCountdownCoarse(-1)).toBe('0m left')
  })
})

describe('countdownLine', () => {
  const lock: CountdownState = { kind: 'lock', deadlineMs: PLAN_AT, msLeft: 8_073_000 }

  it('says the words exactly, to the second', () => {
    expect(countdownLine(lock, deadlines, true)).toBe('Lock in by 10:00 · 2:14:33 left')
    expect(countdownLine({ kind: 'late' }, deadlines, true)).toBe('Plan deadline 10:00 passed · you can still lock in today')
    expect(countdownLine({ kind: 'done' }, deadlines, true)).toBe('Done for today')
    expect(countdownLine({ kind: 'idle' }, deadlines, true)).toBeNull()
  })

  it('uses the same words to the minute for the Today block', () => {
    expect(countdownLine(lock, deadlines, false)).toBe('Lock in by 10:00 · 2h 14m left')
    expect(countdownLine({ kind: 'late' }, deadlines, false)).toBe('Plan deadline 10:00 passed · you can still lock in today')
    expect(countdownLine({ kind: 'done' }, deadlines, false)).toBe('Done for today')
    expect(countdownLine({ kind: 'idle' }, deadlines, false)).toBeNull()
  })
})

describe('daysLeftHeadline', () => {
  const span: ChallengeSpan = { startDate: '2026-10-01', endDate: '2026-12-31' }
  const headline = (today: string, s: ChallengeSpan = span) => daysLeftHeadline(challengeProgress(s, today), s, today)

  it('shows the number of days left while running', () => {
    expect(headline('2026-10-22')).toEqual({ number: '70', label: 'days left' })
    expect(headline('2026-12-29')).toEqual({ number: '2', label: 'days left' })
    expect(headline('2026-12-30')).toEqual({ number: '1', label: 'day left' })
    expect(headline('2026-12-31')).toEqual({ number: null, label: 'Last day' })
  })

  it('counts days to the start before it begins', () => {
    expect(headline('2026-09-30')).toEqual({ number: null, label: 'Starts tomorrow' })
    expect(headline('2026-09-26')).toEqual({ number: null, label: 'Starts in 5 days' })
    // Across the end of DST in Europe, UTC arithmetic still counts 3.
    const s = { startDate: '2026-10-27', endDate: '2026-11-30' }
    expect(headline('2026-10-24', s)).toEqual({ number: null, label: 'Starts in 3 days' })
  })

  it('says the season is over once it ended', () => {
    expect(headline('2027-01-01')).toEqual({ number: null, label: 'Season over' })
  })
})

describe('the whole day, on fake timers', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('walks lock, late, then done the moment the plan is locked; a check-in changes nothing', () => {
    vi.useFakeTimers()
    let planSetAt: number | null = null
    let checkinAt: number | null = null
    const now = () => state(Date.now(), { planSetAt, checkinAt })

    vi.setSystemTime(at(9, 0))
    const nine = now()
    expect(nine.kind).toBe('lock')
    expect(countdownLine(nine, deadlines, true)).toBe('Lock in by 10:00 · 1:00:00 left')

    vi.setSystemTime(at(10, 0, 0))
    expect(now()).toEqual({ kind: 'late' })

    vi.setSystemTime(at(10, 30))
    planSetAt = Date.now()
    expect(now()).toEqual({ kind: 'done' })

    vi.setSystemTime(at(21, 0))
    checkinAt = Date.now()
    expect(now()).toEqual({ kind: 'done' })

    // The end of the day with a plan and no check-in is still done.
    checkinAt = null
    vi.setSystemTime(at(23, 59))
    expect(now()).toEqual({ kind: 'done' })
  })
})
