/**
 * convex/challengeFullDay.test.ts
 *
 * The full-day rule on the server (29 Nov 2026): no lock-in and no check-in
 * on a day without a task, no email chasing a check-in, a nudge only until
 * the partner has shown up, and inactivity still judged on the raw stamps.
 * Run with: npm run test:convex
 */
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ConvexError } from 'convex/values'
import schema from './schema'
import { api, internal } from './_generated/api'
import { zonedWallTimeToUtc } from './_shared/calendarTime'
import { emptySummary } from './_shared/challengeValidators'
import { dayCounts } from './_shared/challengeDayRule'

const sendMail = vi.fn(async () => ({ messageId: 'x' }))
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}))

const modules = import.meta.glob('./**/*.*s')
type T = ReturnType<typeof convexTest>

const BERLIN = 'Europe/Berlin'
const at = (date: string, hhmm: string) => zonedWallTimeToUtc(date, `${hhmm}:00`, BERLIN).getTime()
const DAY = '2026-10-22'

const setup = {
  name: 'Q4 push',
  startDate: '2026-10-01',
  endDate: '2026-12-31',
  goals: ['Ship it'],
  donts: ['No doomscrolling'],
  planDeadline: '10:00',
  checkinDeadline: '23:59',
}

/** One task on the list; a private one counts just the same. */
const planned = () => ({ ...emptySummary(), top3: [{ title: 'Write the report', isDone: false }] })
const privateOnly = () => ({ ...emptySummary(), privateCount: 1 })

async function signUp(t: T, email: string) {
  const id = await t.run(async (ctx) => ctx.db.insert('users', { email }))
  return { id, as: t.withIdentity({ subject: `${id}|s1` }) }
}

async function pair(t: T) {
  const a = await signUp(t, 'a@example.com')
  const b = await signUp(t, 'b@example.com')
  const { challengeId } = await a.as.mutation(api.challenges.createChallenge, { ...setup, timezone: BERLIN, displayName: 'Kin' })
  const { token } = await a.as.mutation(api.challenges.createInvite, { challengeId })
  await b.as.mutation(api.challenges.acceptInvite, { token, timezone: BERLIN, displayName: 'Sam' })
  return { a, b, challengeId }
}

async function refusal(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(ConvexError)
    return (e as ConvexError<{ code: string; message: string }>).data
  }
  throw new Error('expected a refusal')
}

const days = (t: T) => t.run(async (ctx) => ctx.db.query('challengeDays').collect())
const members = (t: T) => t.run(async (ctx) => ctx.db.query('challengeMembers').collect())

beforeEach(() => {
  process.env.GMAIL_SMTP_USER = 'sender@example.com'
  process.env.GMAIL_SMTP_APP_PASSWORD = 'app-password'
  process.env.SITE_URL = 'https://ket-deepwork.vercel.app'
  sendMail.mockClear()
  vi.useFakeTimers({ now: at(DAY, '09:00') })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('no task, no act', () => {
  test('lock-in on an empty day is refused and writes no stamp', async () => {
    const t = convexTest(schema, modules)
    const { a, challengeId } = await pair(t)
    const before = await members(t)
    expect(await refusal(a.as.mutation(api.challenges.lockInPlan, { date: DAY, summary: emptySummary() }))).toEqual({
      code: 'noTasks',
      message: 'Add at least one task before you lock in',
    })
    expect(await refusal(a.as.mutation(api.challenges.lockInPlan, { date: DAY, summary: emptySummary(), challengeId }))).toMatchObject({ code: 'noTasks' })
    expect((await days(t)).filter((d) => d.planSetAt)).toHaveLength(0)
    expect(await members(t)).toEqual(before)
  })

  test('check-in on an empty day is refused and writes no stamp', async () => {
    const t = convexTest(schema, modules)
    const { a, challengeId } = await pair(t)
    expect(await refusal(a.as.mutation(api.challenges.checkIn, { challengeId, date: DAY, summary: emptySummary(), dontsBroken: [] }))).toEqual({
      code: 'noTasks',
      message: 'Add at least one task before you check in',
    })
    expect((await days(t)).filter((d) => d.checkinAt)).toHaveLength(0)
  })

  test('one task is enough, and a private task counts', async () => {
    const t = convexTest(schema, modules)
    const { a, b, challengeId } = await pair(t)
    const locked = await a.as.mutation(api.challenges.lockInPlan, { date: DAY, summary: planned() })
    expect(locked.planSetAt).toBe(at(DAY, '09:00'))
    const checked = await b.as.mutation(api.challenges.checkIn, { challengeId, date: DAY, summary: privateOnly(), dontsBroken: [] })
    expect(checked.checkinAt).toBe(at(DAY, '09:00'))
  })
})

describe('the old refusals still hold', () => {
  test('signed out, a non-member and an ended challenge', async () => {
    const t = convexTest(schema, modules)
    const { a, challengeId } = await pair(t)
    const stranger = await signUp(t, 'c@example.com')
    await expect(t.mutation(api.challenges.lockInPlan, { date: DAY, summary: planned() })).rejects.toThrow('Not authenticated')
    await expect(t.mutation(api.challenges.checkIn, { challengeId, date: DAY, summary: planned(), dontsBroken: [] })).rejects.toThrow('Not authenticated')
    expect((await refusal(stranger.as.mutation(api.challenges.lockInPlan, { date: DAY, summary: planned(), challengeId }))).message).toBe('You are not in this challenge')
    expect((await refusal(stranger.as.mutation(api.challenges.checkIn, { challengeId, date: DAY, summary: planned(), dontsBroken: [] }))).message).toBe('You are not in this challenge')
    expect((await refusal(stranger.as.mutation(api.challenges.nudgePartner, { challengeId }))).message).toBe('You are not in this challenge')
    expect(await days(t)).toHaveLength(0)
    await t.mutation(internal.challengesInternal.endChallenge, { challengeId })
    expect((await refusal(a.as.mutation(api.challenges.lockInPlan, { date: DAY, summary: planned(), challengeId }))).message).toBe('This challenge has ended')
    expect((await refusal(a.as.mutation(api.challenges.checkIn, { challengeId, date: DAY, summary: planned(), dontsBroken: [] }))).message).toBe('This challenge has ended')
  })
})

describe('nothing chases the check-in', () => {
  test('the sweep at 22:00 sends nothing to a member who locked in, and nothing to one who did not', async () => {
    const t = convexTest(schema, modules)
    const { a } = await pair(t)
    await a.as.mutation(api.challenges.lockInPlan, { date: DAY, summary: planned() })
    vi.setSystemTime(at(DAY, '22:00'))
    await t.action(internal.reminders.sweep, {})
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(sendMail).not.toHaveBeenCalled()
  })

  test('the plan reminder still goes out at noon, and stops once the member has checked in', async () => {
    const t = convexTest(schema, modules)
    const { a, challengeId } = await pair(t)
    await a.as.mutation(api.challenges.checkIn, { challengeId, date: DAY, summary: planned(), dontsBroken: [] })
    vi.setSystemTime(at(DAY, '12:00'))
    await t.action(internal.reminders.sweep, {})
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const to = sendMail.mock.calls.map((c) => (c as unknown as [{ to: string }])[0].to)
    expect(to).toEqual(['b@example.com'])
  })
})

describe('a nudge is for showing up', () => {
  test('refused once the partner has locked in, in the evening too; no email', async () => {
    const t = convexTest(schema, modules)
    const { a, b, challengeId } = await pair(t)
    await b.as.mutation(api.challenges.lockInPlan, { date: DAY, summary: planned() })
    for (const hhmm of ['11:00', '22:00']) {
      vi.setSystemTime(at(DAY, hhmm))
      expect(await refusal(a.as.mutation(api.challenges.nudgePartner, { challengeId }))).toEqual({ code: 'nudgeRule', message: 'They have already shown up today' })
    }
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(sendMail).not.toHaveBeenCalled()
  })

  test('accepted in the evening while the partner has done nothing, and it asks for the plan', async () => {
    const t = convexTest(schema, modules)
    const { a, challengeId } = await pair(t)
    vi.setSystemTime(at(DAY, '22:00'))
    await a.as.mutation(api.challenges.nudgePartner, { challengeId })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(sendMail).toHaveBeenCalledTimes(1)
    const mail = (sendMail.mock.calls[0] as unknown as [{ to: string; subject: string }])[0]
    expect(mail.to).toBe('b@example.com')
    expect(mail.subject).toContain("lock in today's plan")
  })
})

describe('inactivity reads the stamps, not the task count', () => {
  test('past days stamped on an empty list (written before the rule) do not raise a warning', async () => {
    const t = convexTest(schema, modules)
    const { a, b, challengeId } = await pair(t)
    // Rows as the old rules could write them: a stamp, an empty summary.
    await t.run(async (ctx) => {
      for (const u of [a, b]) {
        for (const date of ['2026-10-19', '2026-10-20', '2026-10-21']) {
          await ctx.db.insert('challengeDays', {
            challengeId,
            userId: u.id,
            date,
            summary: emptySummary(),
            summaryUpdatedAt: at(date, '09:00'),
            planSetAt: at(date, '09:00'),
            dontsBroken: [],
            remindersSent: { plan: 0, checkin: 0 },
          })
        }
      }
    })
    const before = await days(t)
    await t.action(internal.reminders.sweep, {})
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect((await t.run(async (ctx) => ctx.db.get(challengeId)))!.warning).toBeUndefined()
    expect((await t.run(async (ctx) => ctx.db.get(challengeId)))!.status).toBe('active')
    // Reading the season rewrites nothing.
    await a.as.query(api.challenges.history, { challengeId, toDate: '2026-10-21', partnerToDate: '2026-10-21' })
    expect(await days(t)).toEqual(before)
  })
})

describe('my own day on the list and on Review', () => {
  // todayCards feeds the Challenges list and Review. Without the summary the
  // client cannot see that my locked day holds a task, and showed
  // "no tasks written" for a full day (found 3 Dec 2026).
  test('todayCards returns my summary, so my locked day counts as full', async () => {
    const t = convexTest(schema, modules)
    const { a, challengeId } = await pair(t)
    await a.as.mutation(api.challenges.lockInPlan, { date: DAY, summary: planned() })
    const [card] = await a.as.query(api.challenges.todayCards, { myDate: DAY, cards: [{ challengeId, partnerDate: DAY }] })
    expect(card!.mine).not.toBeNull()
    expect(card!.mine!.summary.top3).toEqual([{ title: 'Write the report', isDone: false }])
    expect(dayCounts(card!.mine)).toBe(true)
  })
})
