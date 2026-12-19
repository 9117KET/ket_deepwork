/**
 * convex/reminderSettings.test.ts
 *
 * The personal "plan your day" email, end to end against a mocked nodemailer:
 * the default-on row, the opt-out that sticks, the learned send time, and every
 * reason not to send. Feature record: docs/features/2026-12-19-personal-reminders.md.
 */
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import schema from './schema'
import { api, internal } from './_generated/api'
import { zonedWallTimeToUtc } from './_shared/calendarTime'
import * as reminderSettingsModule from './reminderSettings'

const sendMail = vi.fn(async () => ({ messageId: 'x' }))
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}))

const modules = import.meta.glob('./**/*.*s')

const BERLIN = 'Europe/Berlin'
const at = (date: string, hhmm: string, tz = BERLIN) => zonedWallTimeToUtc(date, `${hhmm}:00`, tz).getTime()

async function signUp(t: ReturnType<typeof convexTest>, email: string) {
  const id = await t.run(async (ctx) => ctx.db.insert('users', { email }))
  return { id, as: t.withIdentity({ subject: `${id}|s1` }) }
}

const rows = (t: ReturnType<typeof convexTest>) => t.run(async (ctx) => ctx.db.query('reminderSettings').collect())
const claim = (t: ReturnType<typeof convexTest>, nowMs: number) =>
  t.mutation(internal.reminderSettings.claimPersonalReminders, { nowMs })

beforeEach(() => {
  process.env.GMAIL_SMTP_USER = 'sender@example.com'
  process.env.GMAIL_SMTP_APP_PASSWORD = 'app-password'
  process.env.SITE_URL = 'https://ket-deepwork.vercel.app'
  sendMail.mockClear()
  vi.useFakeTimers()
  vi.setSystemTime(at('2026-12-19', '07:00'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('settings', () => {
  test('the first app open switches reminders on; switching off survives the next open', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    expect(await a.as.query(api.reminderSettings.mySettings, {})).toBeNull()

    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    expect(await a.as.query(api.reminderSettings.mySettings, {})).toEqual({
      enabled: true,
      fallbackTime: '08:00',
      usualMinutes: null,
      sendMinutes: 480,
    })

    await a.as.mutation(api.reminderSettings.update, { timezone: BERLIN, enabled: false, fallbackTime: '06:30' })
    vi.setSystemTime(at('2026-12-19', '09:00'))
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    expect(await a.as.query(api.reminderSettings.mySettings, {})).toMatchObject({ enabled: false, fallbackTime: '06:30' })
    expect(await rows(t)).toHaveLength(1)
  })

  test('bad input is refused with a sentence', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await expect(a.as.mutation(api.reminderSettings.touch, { timezone: 'Mars/Olympus' })).rejects.toThrow()
    await expect(a.as.mutation(api.reminderSettings.update, { timezone: BERLIN, fallbackTime: '8am' })).rejects.toThrow()
    expect(await rows(t)).toHaveLength(0)
  })

  test('markPlanned takes only today or tomorrow, once per date, at the server’s time', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await a.as.mutation(api.reminderSettings.markPlanned, { date: '2026-12-19' })
    vi.setSystemTime(at('2026-12-19', '09:00'))
    await a.as.mutation(api.reminderSettings.markPlanned, { date: '2026-12-19' })
    await a.as.mutation(api.reminderSettings.markPlanned, { date: '2026-12-20' })
    await expect(a.as.mutation(api.reminderSettings.markPlanned, { date: '2026-12-25' })).rejects.toThrow()
    const [row] = await rows(t)
    expect(row.plannedAt).toEqual([
      { date: '2026-12-19', at: at('2026-12-19', '07:00') },
      { date: '2026-12-20', at: at('2026-12-19', '09:00') },
    ])
  })
})

describe('late enrolment', () => {
  test('signing up, switching on or coming back in the afternoon sends nothing that day', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    vi.setSystemTime(at('2026-12-19', '15:00'))
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    expect(await claim(t, at('2026-12-19', '15:15'))).toEqual([])
    await a.as.mutation(api.reminderSettings.update, { timezone: BERLIN, enabled: false })
    vi.setSystemTime(at('2026-12-19', '16:00'))
    await a.as.mutation(api.reminderSettings.update, { timezone: BERLIN, enabled: true })
    expect(await claim(t, at('2026-12-19', '16:15'))).toEqual([])
    // Back after 15 days away, in the evening: nothing until the next morning.
    vi.setSystemTime(at('2027-01-03', '17:00'))
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    expect(await claim(t, at('2027-01-03', '17:15'))).toEqual([])
    expect(await claim(t, at('2027-01-04', '08:00'))).toHaveLength(1)
  })

  test('markPlanned is ignored while off, and counts as being seen while on', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await a.as.mutation(api.reminderSettings.update, { timezone: BERLIN, enabled: false })
    await a.as.mutation(api.reminderSettings.markPlanned, { date: '2026-12-19' })
    expect((await rows(t))[0].plannedAt).toEqual([])
    await a.as.mutation(api.reminderSettings.update, { timezone: BERLIN, enabled: true })
    vi.setSystemTime(at('2026-12-19', '09:30'))
    await a.as.mutation(api.reminderSettings.markPlanned, { date: '2026-12-19' })
    expect((await rows(t))[0].lastSeenAt).toBe(at('2026-12-19', '09:30'))
  })
})

describe('access', () => {
  test('signed out: every public function refuses and nothing is written', async () => {
    const t = convexTest(schema, modules)
    await expect(t.query(api.reminderSettings.mySettings, {})).rejects.toThrow('Not authenticated')
    await expect(t.mutation(api.reminderSettings.touch, { timezone: BERLIN })).rejects.toThrow('Not authenticated')
    await expect(t.mutation(api.reminderSettings.update, { timezone: BERLIN, enabled: false })).rejects.toThrow('Not authenticated')
    await expect(t.mutation(api.reminderSettings.markPlanned, { date: '2026-12-19' })).rejects.toThrow('Not authenticated')
    expect(await rows(t)).toHaveLength(0)
  })

  test('one user’s calls never touch another user’s row', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    const b = await signUp(t, 'b@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await b.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await a.as.mutation(api.reminderSettings.update, { timezone: BERLIN, enabled: false })
    expect(await b.as.query(api.reminderSettings.mySettings, {})).toMatchObject({ enabled: true })
  })

  test('only the claim is internal; the public four take no user id', () => {
    type Registered = { isPublic?: boolean; isInternal?: boolean }
    const fns = Object.entries(reminderSettingsModule).filter(
      ([, f]) => typeof f === 'function' && ((f as Registered).isPublic || (f as Registered).isInternal),
    ) as Array<[string, Registered]>
    expect(fns.filter(([, f]) => f.isInternal).map(([n]) => n)).toEqual(['claimPersonalReminders'])
    expect(fns.filter(([, f]) => f.isPublic).map(([n]) => n).sort()).toEqual(['markPlanned', 'mySettings', 'switchOffByToken', 'touch', 'update'])
  })
})

describe('claimPersonalReminders', () => {
  test('due at the fallback time, once a day, to the account’s own address', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })

    expect(await claim(t, at('2026-12-19', '07:59'))).toEqual([])
    expect(await claim(t, at('2026-12-19', '08:00'))).toMatchObject([
      { to: 'a@example.com', localDate: '2026-12-19', usualMinutes: null, sendMinutes: 480 },
    ])
    expect(await claim(t, at('2026-12-19', '08:15'))).toEqual([])
    expect(await claim(t, at('2026-12-20', '08:00'))).toHaveLength(1)
  })

  test('learned time: 30 minutes after the usual first task', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    for (const [date, hhmm] of [['2026-12-16', '07:00'], ['2026-12-17', '07:40'], ['2026-12-18', '07:50']] as const) {
      vi.setSystemTime(at(date, hhmm))
      await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
      await a.as.mutation(api.reminderSettings.markPlanned, { date })
    }
    vi.setSystemTime(at('2026-12-19', '07:00'))
    expect(await a.as.query(api.reminderSettings.mySettings, {})).toMatchObject({ usualMinutes: 460, sendMinutes: 490 })
    expect(await claim(t, at('2026-12-19', '08:09'))).toEqual([])
    expect(await claim(t, at('2026-12-19', '08:10'))).toMatchObject([{ usualMinutes: 460, sendMinutes: 490 }])
  })

  test('no email when today already has a task in the planner', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await t.run(async (ctx) =>
      ctx.db.insert('plannerDays', { userId: a.id, date: '2026-12-19', tasks: [{ id: 't1', title: 'Write' }], deepWorkSessions: [] }),
    )
    expect(await claim(t, at('2026-12-19', '09:00'))).toEqual([])
    // Handled for the day: the planner is read once, not on every sweep.
    expect((await rows(t))[0].handledDate).toBe('2026-12-19')
  })

  test('no email when switched off, or unseen for 14 days', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    const b = await signUp(t, 'b@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await a.as.mutation(api.reminderSettings.update, { timezone: BERLIN, enabled: false })
    await b.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    expect(await claim(t, at('2027-01-05', '09:00'))).toEqual([])
    expect(await claim(t, at('2026-12-19', '09:00'))).toEqual([expect.objectContaining({ to: 'b@example.com' })])
  })

  test('no personal email while in a running challenge', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await a.as.mutation(api.challenges.createChallenge, {
      name: 'Q1',
      startDate: '2026-12-19',
      endDate: '2027-03-31',
      goals: [],
      donts: [],
      planDeadline: '10:00',
      checkinDeadline: '23:59',
      timezone: BERLIN,
      displayName: 'Kin',
    })
    expect(await claim(t, at('2026-12-19', '09:00'))).toEqual([])
  })

  test('an upcoming challenge does not silence the personal email before it starts', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await a.as.mutation(api.challenges.createChallenge, {
      name: 'H1',
      startDate: '2027-01-04',
      endDate: '2027-06-30',
      goals: [],
      donts: [],
      planDeadline: '10:00',
      checkinDeadline: '23:59',
      timezone: BERLIN,
      displayName: 'Kin',
    })
    expect(await claim(t, at('2026-12-19', '09:00'))).toHaveLength(1)
    vi.setSystemTime(at('2027-01-04', '07:00'))
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    expect(await claim(t, at('2027-01-04', '09:00'))).toEqual([])
  })
})

describe('sweep', () => {
  test('sends the email, which says how to switch it off', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    vi.setSystemTime(at('2026-12-19', '08:05'))
    const result = await t.action(internal.reminders.sweep, {})
    expect(result).toEqual({ due: 1, sent: 1 })
    expect(sendMail).toHaveBeenCalledTimes(1)
    const mail = (sendMail.mock.calls[0] as unknown as [{ to: string; subject: string; text: string }])[0]
    expect(mail.to).toBe('a@example.com')
    expect(mail.subject).toBe('Plan your day')
    expect(mail.text).toContain('https://ket-deepwork.vercel.app/?reminders=open')
    const [row] = await rows(t)
    expect(mail.text).toContain(`https://ket-deepwork.vercel.app/reminders/off?token=${row.unsubscribeToken}`)
  })
})

describe('switchOffByToken', () => {
  test('the email’s token switches that user off without signing in, and only that user', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    const b = await signUp(t, 'b@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    await b.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    const tokenA = (await rows(t)).find((r) => r.userId === a.id)!.unsubscribeToken!
    expect(await t.mutation(api.reminderSettings.switchOffByToken, { token: tokenA })).toEqual({ ok: true })
    expect(await a.as.query(api.reminderSettings.mySettings, {})).toMatchObject({ enabled: false })
    expect(await b.as.query(api.reminderSettings.mySettings, {})).toMatchObject({ enabled: true })
  })

  test('a wrong, short or empty token changes nothing', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await a.as.mutation(api.reminderSettings.touch, { timezone: BERLIN })
    for (const token of ['', 'short', '00000000-0000-4000-8000-000000000000', 'x'.repeat(200)]) {
      expect(await t.mutation(api.reminderSettings.switchOffByToken, { token })).toEqual({ ok: false })
    }
    expect(await a.as.query(api.reminderSettings.mySettings, {})).toMatchObject({ enabled: true })
  })

  test('a row made before tokens existed gets one on its first email', async () => {
    const t = convexTest(schema, modules)
    const a = await signUp(t, 'a@example.com')
    await t.run(async (ctx) =>
      ctx.db.insert('reminderSettings', { userId: a.id, enabled: true, fallbackTime: '08:00', timezone: BERLIN, lastSeenAt: at('2026-12-19', '07:00'), plannedAt: [] }),
    )
    const [due] = await claim(t, at('2026-12-19', '08:00'))
    expect(due.unsubscribeToken).toMatch(/^[0-9a-f-]{36}$/)
    expect((await rows(t))[0].unsubscribeToken).toBe(due.unsubscribeToken)
  })
})
