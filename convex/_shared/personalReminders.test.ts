import { describe, expect, test } from 'vitest'
import { zonedWallTimeToUtc } from './calendarTime'
import {
  HISTORY_DAYS,
  personalReminderDue,
  sendMinutes,
  usualPlanMinutes,
  withPlannedStamp,
  type PersonalReminderRow,
  type PlannedStamp,
} from './personalReminders'

const BERLIN = 'Europe/Berlin'
const at = (date: string, hhmm: string, tz = BERLIN) => zonedWallTimeToUtc(date, `${hhmm}:00`, tz).getTime()
const stamp = (date: string, hhmm: string, tz = BERLIN): PlannedStamp => ({ date, at: at(date, hhmm, tz) })

const row = (over: Partial<PersonalReminderRow> = {}): PersonalReminderRow => ({
  enabled: true,
  timezone: BERLIN,
  fallbackTime: '08:00',
  lastSeenAt: at('2026-12-19', '07:00'),
  plannedAt: [],
  ...over,
})

describe('usualPlanMinutes', () => {
  test('null below three morning stamps', () => {
    expect(usualPlanMinutes([stamp('2026-12-17', '07:10'), stamp('2026-12-18', '07:40')], BERLIN, '2026-12-19')).toBeNull()
  })

  test('the median of the morning stamps, on the person’s own clock', () => {
    const s = [stamp('2026-12-15', '09:00'), stamp('2026-12-16', '07:00'), stamp('2026-12-17', '07:40')]
    expect(usualPlanMinutes(s, BERLIN, '2026-12-19')).toBe(7 * 60 + 40)
  })

  test('an even count averages the middle two', () => {
    const s = [stamp('2026-12-15', '07:00'), stamp('2026-12-16', '07:20'), stamp('2026-12-17', '07:40'), stamp('2026-12-18', '10:00')]
    expect(usualPlanMinutes(s, BERLIN, '2026-12-19')).toBe(7 * 60 + 30)
  })

  test('a day planned the evening before is not a morning sample', () => {
    const evening = { date: '2026-12-18', at: at('2026-12-17', '22:00') }
    const s = [stamp('2026-12-15', '07:00'), stamp('2026-12-16', '07:20'), evening]
    expect(usualPlanMinutes(s, BERLIN, '2026-12-19')).toBeNull()
  })

  test('today and anything older than the window are ignored', () => {
    const s = [stamp('2026-11-01', '06:00'), stamp('2026-11-02', '06:00'), stamp('2026-11-03', '06:00'), stamp('2026-12-19', '06:00')]
    expect(usualPlanMinutes(s, BERLIN, '2026-12-19')).toBeNull()
  })
})

describe('sendMinutes', () => {
  test('usual time plus 30 minutes', () => expect(sendMinutes(7 * 60 + 40, '08:00')).toBe(8 * 60 + 10))
  test('the fallback without a usual time', () => expect(sendMinutes(null, '06:45')).toBe(6 * 60 + 45))
  test('a broken fallback reads as 08:00', () => expect(sendMinutes(null, '25:99')).toBe(8 * 60))
  test('never later than 21:00', () => expect(sendMinutes(22 * 60, '08:00')).toBe(21 * 60))
  test('never earlier than 05:00', () => {
    expect(sendMinutes(30, '08:00')).toBe(5 * 60)
    expect(sendMinutes(null, '02:00')).toBe(5 * 60)
  })
})

describe('personalReminderDue', () => {
  test('due at the fallback time, not a minute before', () => {
    expect(personalReminderDue(row(), at('2026-12-19', '07:59'))).toBeNull()
    expect(personalReminderDue(row(), at('2026-12-19', '08:00'))).toEqual({ localDate: '2026-12-19', usualMinutes: null, sendMinutes: 480 })
  })

  test('due 30 minutes after the usual time', () => {
    const plannedAt = [stamp('2026-12-16', '07:00'), stamp('2026-12-17', '07:40'), stamp('2026-12-18', '07:50')]
    expect(personalReminderDue(row({ plannedAt }), at('2026-12-19', '08:09'))).toBeNull()
    expect(personalReminderDue(row({ plannedAt }), at('2026-12-19', '08:10'))?.sendMinutes).toBe(8 * 60 + 10)
  })

  test('nothing when off, already handled, already planned, or long unseen', () => {
    const now = at('2026-12-19', '09:00')
    expect(personalReminderDue(row({ enabled: false }), now)).toBeNull()
    expect(personalReminderDue(row({ handledDate: '2026-12-19' }), now)).toBeNull()
    expect(personalReminderDue(row({ plannedAt: [stamp('2026-12-19', '08:30')] }), now)).toBeNull()
    expect(personalReminderDue(row({ lastSeenAt: at('2026-12-01', '07:00') }), now)).toBeNull()
  })

  test('only within two hours of the send time: a sign-up in the afternoon gets nothing that day', () => {
    expect(personalReminderDue(row(), at('2026-12-19', '09:59'))).not.toBeNull()
    expect(personalReminderDue(row(), at('2026-12-19', '10:00'))).toBeNull()
    expect(personalReminderDue(row({ lastSeenAt: at('2026-12-19', '15:00') }), at('2026-12-19', '15:15'))).toBeNull()
    expect(personalReminderDue(row(), at('2026-12-19', '22:30'))).toBeNull()
  })

  test('stamps just after midnight never give a night-time email', () => {
    const plannedAt = [stamp('2026-12-16', '00:30'), stamp('2026-12-17', '00:40'), stamp('2026-12-18', '00:20')]
    expect(personalReminderDue(row({ plannedAt }), at('2026-12-19', '01:05'))).toBeNull()
    expect(personalReminderDue(row({ plannedAt }), at('2026-12-19', '05:00'))?.sendMinutes).toBe(5 * 60)
  })

  test('judged on the person’s own clock', () => {
    const ny = row({ timezone: 'America/New_York', lastSeenAt: at('2026-12-19', '07:00') })
    // 08:00 in Berlin is 02:00 in New York: not due there yet.
    expect(personalReminderDue(ny, at('2026-12-19', '08:00'))).toBeNull()
    expect(personalReminderDue(ny, at('2026-12-19', '08:00', 'America/New_York'))?.localDate).toBe('2026-12-19')
  })
})

describe('withPlannedStamp', () => {
  test('one stamp per date; the first one wins', () => {
    const s = withPlannedStamp([stamp('2026-12-18', '07:00')], stamp('2026-12-18', '09:00'))
    expect(s).toHaveLength(1)
    expect(s[0].at).toBe(at('2026-12-18', '07:00'))
  })

  test('keeps only the newest days', () => {
    let s: PlannedStamp[] = []
    for (let d = 1; d <= 20; d++) s = withPlannedStamp(s, stamp(`2026-12-${String(d).padStart(2, '0')}`, '07:00'))
    expect(s).toHaveLength(HISTORY_DAYS)
    expect(s[0].date).toBe('2026-12-07')
  })
})
