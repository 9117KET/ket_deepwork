/**
 * convex/challengeInactivity.test.ts
 *
 * The sweep's inactivity rule end to end, against a mocked nodemailer: one
 * full quiet local day warns (past the plan deadline), an act clears it,
 * three in a row drop the member (a solo challenge closes). Also: one plan email for a
 * member who owes the same lock-in in two challenges.
 * Run with: npm run test:convex
 */
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import schema from './schema'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { zonedWallTimeToUtc } from './_shared/calendarTime'
import { emptySummary } from './_shared/challengeValidators'

const sendMail = vi.fn(async () => ({ messageId: 'x' }))
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}))

const modules = import.meta.glob('./**/*.*s')

const BERLIN = 'Europe/Berlin'
const NY = 'America/New_York'
const SITE = 'https://ket-deepwork.vercel.app'
const at = (date: string, hhmm: string, tz: string) => zonedWallTimeToUtc(date, `${hhmm}:00`, tz).getTime()

const setup = {
  name: 'Q4 push',
  startDate: '2026-10-01',
  endDate: '2026-12-31',
  goals: [],
  donts: [],
  planDeadline: '10:00',
  checkinDeadline: '23:59',
}

type T = ReturnType<typeof convexTest>
type Mail = { to: string; subject: string; text: string }

async function signUp(t: T, email: string) {
  const id = await t.run(async (ctx) => ctx.db.insert('users', { email }))
  return { id, as: t.withIdentity({ subject: `${id}|s1` }) }
}

/** Kin (Berlin) and Sam (New York) both join on 18 Oct. */
async function pair(t: T) {
  vi.setSystemTime(at('2026-10-18', '12:00', BERLIN))
  const kin = await signUp(t, 'kin@example.com')
  const sam = await signUp(t, 'sam@example.com')
  const { challengeId } = await kin.as.mutation(api.challenges.createChallenge, { ...setup, timezone: BERLIN, displayName: 'Kin' })
  const { token } = await kin.as.mutation(api.challenges.createInvite, { challengeId })
  await sam.as.mutation(api.challenges.acceptInvite, { token, timezone: NY, displayName: 'Sam' })
  return { kin, sam, challengeId }
}

/** Kin locks in every day from the 18th to `last`, so only Sam is ever quiet. */
async function kinActsThrough(t: T, challengeId: Id<'challenges'>, kinId: string, last: number) {
  await t.run(async (ctx) => {
    for (let day = 18; day <= last; day++) {
      await ctx.db.insert('challengeDays', {
        challengeId,
        userId: kinId,
        date: `2026-10-${day}`,
        summary: emptySummary(),
        summaryUpdatedAt: 0,
        planSetAt: at(`2026-10-${day}`, '09:00', BERLIN),
        dontsBroken: [],
        remindersSent: { plan: 0, checkin: 0 },
      })
    }
  })
}

/** Runs the cron's sweep at `nowMs` and returns the mails it sent. */
async function sweepAt(t: T, nowMs: number): Promise<Mail[]> {
  sendMail.mockClear()
  vi.setSystemTime(nowMs)
  await t.action(internal.reminders.sweep, {})
  return sendMail.mock.calls.map((c) => (c as unknown as [Mail])[0])
}

const words = (s: string) => s.replace(/\s+/g, ' ').trim()

const challengeRow = async (t: T) => (await t.run(async (ctx) => ctx.db.query('challenges').take(1)))[0]!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  process.env.GMAIL_SMTP_USER = 'sender@example.com'
  process.env.GMAIL_SMTP_APP_PASSWORD = 'app-password'
  process.env.SITE_URL = SITE
  sendMail.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
})

const memberOf = async (t: T, userId: string) =>
  (await t.run(async (ctx) => ctx.db.query('challengeMembers').collect())).find((m) => m.userId === userId)!

const subjects = (mails: Mail[]) => mails.map((m) => m.subject)
const warnings = (mails: Mail[]) => mails.filter((m) => m.subject === 'A missed day in Q4 push')

describe('inactivity: warn after 1 missed day, drop after 3', () => {
  test('one quiet day warns both members of a pair, past the plan deadline only; the warned member still gets reminders; an act clears it and is not re-warned', async () => {
    const t = convexTest(schema, modules)
    const { kin, sam, challengeId } = await pair(t)
    await kinActsThrough(t, challengeId, kin.id, 24)
    const link = `${SITE}/challenge/${challengeId}`

    // Sam joined on the 18th, which never counts; the 19th is the first day judged.
    expect(warnings(await sweepAt(t, at('2026-10-19', '11:00', NY)))).toEqual([])
    // 08:00 New York on the 20th: the 19th was quiet, but the plan deadline (10:00) has not passed.
    expect(await sweepAt(t, at('2026-10-20', '08:00', NY))).toEqual([])
    expect((await memberOf(t, sam.id)).warning).toBeUndefined()

    const mails = await sweepAt(t, at('2026-10-20', '10:05', NY))
    const warned = warnings(mails)
    expect(warned.map((m) => m.to).sort()).toEqual(['kin@example.com', 'sam@example.com'])
    expect(words(warned.find((m) => m.to === 'sam@example.com')!.text)).toBe(
      words(
        `Hi Sam, You did not lock in a plan or check in yesterday in "Q4 push". Lock in or check in today or tomorrow and you stay in. After 3 quiet days in a row you drop out, and the others carry on. ${link}`,
      ),
    )
    expect(words(warned.find((m) => m.to === 'kin@example.com')!.text)).toBe(
      words(
        `Hi Kin, Sam did not lock in a plan or check in yesterday in "Q4 push". If Sam stays quiet today and tomorrow, Sam drops out and you carry on. A nudge from the challenge page may help. ${link}`,
      ),
    )
    // The warned member still gets the plan reminder in the same pass.
    expect(mails.some((m) => m.to === 'sam@example.com' && m.subject.startsWith("Lock in today's plan"))).toBe(true)
    expect((await memberOf(t, sam.id)).warning).toEqual({ missedSince: '2026-10-19', issuedAt: at('2026-10-20', '10:05', NY) })
    expect((await challengeRow(t)).warning).toBeUndefined()

    // Each member sees it as "me" or "not me", never a user id; `warnings` lists it too.
    const samEntry = (await sam.as.query(api.challenges.myChallenges, {}))[0]!
    expect(samEntry.challenge.warning).toEqual({
      forMe: true,
      missedSince: '2026-10-19',
      issuedAt: at('2026-10-20', '10:05', NY),
      memberKey: samEntry.me.key,
      displayName: 'Sam',
    })
    const kinView = (await kin.as.query(api.challenges.myChallenges, {}))[0]!.challenge
    expect(kinView.warning?.forMe).toBe(false)
    expect(kinView.warnings).toHaveLength(1)
    expect(JSON.stringify(kinView)).not.toContain(sam.id)

    // No second warning; the next plan reminder still comes two hours on.
    expect(warnings(await sweepAt(t, at('2026-10-20', '10:20', NY)))).toEqual([])
    expect(subjects(await sweepAt(t, at('2026-10-20', '12:10', NY)))).toEqual(["Lock in today's plan — Q4 push"])

    // Sam locks in on the 21st: the warning goes in the same mutation, and the sweep
    // does not warn again for the quiet 20th, because Sam acted today.
    vi.setSystemTime(at('2026-10-21', '07:00', NY))
    await sam.as.mutation(api.challenges.lockInPlan, { date: '2026-10-21', summary: { ...emptySummary(), tasksTotal: 1 } })
    expect((await memberOf(t, sam.id)).warning).toBeUndefined()
    expect(warnings(await sweepAt(t, at('2026-10-21', '10:30', NY)))).toEqual([])
    expect((await memberOf(t, sam.id)).warning).toBeUndefined()
    // The 21st was a day with an act, so the 22nd starts clean too.
    expect(warnings(await sweepAt(t, at('2026-10-22', '10:30', NY)))).toEqual([])
  })

  test('three quiet days in a row drop the quiet member of a pair; the other carries on alone', async () => {
    const t = convexTest(schema, modules)
    const { kin, sam, challengeId } = await pair(t)
    await kinActsThrough(t, challengeId, kin.id, 24)
    // An empty row (a planner sync, a nudge) counts as a missed day like no row at all.
    await t.run(async (ctx) => {
      await ctx.db.insert('challengeDays', {
        challengeId,
        userId: sam.id,
        date: '2026-10-20',
        summary: emptySummary(),
        summaryUpdatedAt: 0,
        dontsBroken: [],
        remindersSent: { plan: 0, checkin: 0 },
      })
    })

    expect(warnings(await sweepAt(t, at('2026-10-20', '10:05', NY)))).toHaveLength(2)
    // Two quiet days: still only warned.
    expect(warnings(await sweepAt(t, at('2026-10-21', '10:05', NY)))).toEqual([])
    expect((await challengeRow(t)).status).toBe('active')
    // Before the deadline on the 22nd nothing happens, even with three quiet days behind.
    expect(await sweepAt(t, at('2026-10-22', '08:00', NY))).toEqual([])

    const mails = await sweepAt(t, at('2026-10-22', '10:05', NY))
    expect(mails.find((m) => m.to === 'sam@example.com')!.subject).toBe('You are out of Q4 push for now')
    expect(mails.find((m) => m.to === 'kin@example.com')!.subject).toBe('Sam has dropped out of Q4 push')
    // A pair: the copy says "your partner" and tells the one who stays they can invite again.
    expect(mails.find((m) => m.to === 'sam@example.com')!.text).toMatch(/Your partner carries on\. Everything you recorded is kept: ask them for an invite link/)
    expect(mails.find((m) => m.to === 'kin@example.com')!.text).toMatch(/You carry on alone, and you can invite someone new from the challenge page\./)
    const row = await challengeRow(t)
    expect(row.status).toBe('active')
    expect(await memberOf(t, sam.id)).toMatchObject({ leftAt: at('2026-10-22', '10:05', NY), leftReason: 'inactive' })
    expect((await memberOf(t, sam.id)).warning).toBeUndefined()
    const kinEntry = (await kin.as.query(api.challenges.myChallenges, {}))[0]!
    expect(kinEntry.challenge).toMatchObject({ status: 'active', memberCount: 1, warning: null, warnings: [] })
    expect(await sam.as.query(api.challenges.myChallenges, {})).toEqual([])
  })

  test('both members of a pair quiet: the challenge closes for both, nobody is dropped, so each can still read and reopen it', async () => {
    const t = convexTest(schema, modules)
    const { kin, sam } = await pair(t)
    // Kin is in New York too here, so both are judged in the same sweep.
    await t.run(async (ctx) => {
      for (const m of await ctx.db.query('challengeMembers').collect()) await ctx.db.patch(m._id, { timezone: NY })
    })
    expect(warnings(await sweepAt(t, at('2026-10-20', '10:05', NY)))).toHaveLength(4)
    const mails = await sweepAt(t, at('2026-10-22', '10:05', NY))
    expect(subjects(mails)).toEqual(['Q4 push has closed', 'Q4 push has closed'])
    expect(await challengeRow(t)).toMatchObject({ status: 'ended', endedReason: 'inactive', createdBy: kin.id })
    const rows = await t.run(async (ctx) => ctx.db.query('challengeMembers').collect())
    expect(rows.every((m) => m.leftAt === undefined)).toBe(true)
    expect((await sam.as.query(api.challenges.myChallenges, {}))[0]!.challenge.status).toBe('ended')
    expect((await kin.as.query(api.challenges.myChallenges, {}))[0]!.challenge.status).toBe('ended')
  })

  test('a solo challenge closes after three quiet days; the closed email speaks to its one member', async () => {
    const t = convexTest(schema, modules)
    vi.setSystemTime(at('2026-10-18', '12:00', BERLIN))
    const kin = await signUp(t, 'kin@example.com')
    const { challengeId } = await kin.as.mutation(api.challenges.createChallenge, { ...setup, solo: true, timezone: BERLIN, displayName: 'Kin' })
    const link = `${SITE}/challenge/${challengeId}`

    const warned = warnings(await sweepAt(t, at('2026-10-20', '10:05', BERLIN)))
    expect(warned.map((m) => m.to)).toEqual(['kin@example.com'])
    expect(warned[0]!.text).toMatch(/Lock in or check in today or tomorrow and it stays open\. After 3 quiet days in a row it closes\./)
    expect(warnings(await sweepAt(t, at('2026-10-21', '10:05', BERLIN)))).toEqual([])

    const mails = await sweepAt(t, at('2026-10-22', '10:05', BERLIN))
    expect(subjects(mails)).toEqual(['Q4 push has closed'])
    expect(words(mails[0]!.text)).toBe(
      words(`Hi Kin, "Q4 push" closed after 3 days without a lock-in or check-in. The season stays readable at ${link}, and you can reopen it or start a new one any time.`),
    )
    expect(await challengeRow(t)).toMatchObject({ status: 'ended', endedReason: 'inactive', endedAt: at('2026-10-22', '10:05', BERLIN) })
    // Closed means quiet: nothing more.
    expect(await sweepAt(t, at('2026-10-22', '12:10', BERLIN))).toEqual([])
  })

  test('a quiet member seen first with a long run is warned, then given two days', async () => {
    const t = convexTest(schema, modules)
    const { kin, sam, challengeId } = await pair(t)
    await kinActsThrough(t, challengeId, kin.id, 26)
    // First sweep on the 23rd: Sam's 19th to 22nd are all quiet. Warn for yesterday, do not drop.
    expect(warnings(await sweepAt(t, at('2026-10-23', '10:05', NY)))).toHaveLength(2)
    expect((await memberOf(t, sam.id)).warning?.missedSince).toBe('2026-10-22')
    expect((await memberOf(t, sam.id)).leftAt).toBeUndefined()
    await sweepAt(t, at('2026-10-24', '10:05', NY))
    expect((await memberOf(t, sam.id)).leftAt).toBeUndefined()
    const mails = await sweepAt(t, at('2026-10-25', '10:05', NY))
    expect(subjects(mails)).toContain('Sam has dropped out of Q4 push')
  })

  test('a warning in the old single slot moves onto the member with two fresh days; it never drops on the spot', async () => {
    const t = convexTest(schema, modules)
    const { kin, sam, challengeId } = await pair(t)
    await kinActsThrough(t, challengeId, kin.id, 26)
    await t.run(async (ctx) => ctx.db.patch(challengeId, { warning: { userId: sam.id, missedSince: '2026-10-15', issuedAt: 7 } }))
    // Visible at once in the view, before any sweep moved it.
    expect((await kin.as.query(api.challenges.myChallenges, {}))[0]!.challenge.warnings).toHaveLength(1)

    // 21 Oct: Sam has three quiet days (19th to 21st not yet; 19th and 20th) — moved, not dropped, no new email.
    expect(warnings(await sweepAt(t, at('2026-10-21', '10:05', NY)))).toEqual([])
    expect((await challengeRow(t)).warning).toBeUndefined()
    expect((await memberOf(t, sam.id)).warning).toEqual({ missedSince: '2026-10-20', issuedAt: 7 })
    await sweepAt(t, at('2026-10-22', '10:05', NY))
    expect((await memberOf(t, sam.id)).leftAt).toBeUndefined()
    await sweepAt(t, at('2026-10-23', '10:05', NY))
    expect(await memberOf(t, sam.id)).toMatchObject({ leftReason: 'inactive' })
  })
})

describe('one missed act, one email', () => {
  test('a member in two challenges who misses the plan gets one email naming both; both rows record it', async () => {
    const t = convexTest(schema, modules)
    vi.setSystemTime(at('2026-10-22', '08:00', BERLIN))
    const kin = await signUp(t, 'kin@example.com')
    const sam = await signUp(t, 'sam@example.com')
    const ana = await signUp(t, 'ana@example.com')
    const q4 = (await kin.as.mutation(api.challenges.createChallenge, { ...setup, timezone: BERLIN, displayName: 'Kin' })).challengeId
    const thesis = (await kin.as.mutation(api.challenges.createChallenge, { ...setup, name: 'Thesis sprint', timezone: BERLIN, displayName: 'Kin' }))
      .challengeId
    for (const [id, guest, name] of [
      [q4, sam, 'Sam'],
      [thesis, ana, 'Ana'],
    ] as const) {
      const { token } = await kin.as.mutation(api.challenges.createInvite, { challengeId: id })
      await guest.as.mutation(api.challenges.acceptInvite, { token, timezone: NY, displayName: name })
    }

    // 10:05 Berlin is 04:05 New York: only Kin is past the plan deadline.
    const mails = await sweepAt(t, at('2026-10-22', '10:05', BERLIN))
    expect(mails).toHaveLength(1)
    expect(mails[0]!.to).toBe('kin@example.com')
    expect(mails[0]!.subject).toBe("Lock in today's plan — Q4 push, Thesis sprint")
    expect(mails[0]!.text).toContain(`${SITE}/challenge/${q4}`)
    const rows = await t.run(async (ctx) => ctx.db.query('challengeDays').take(10))
    expect(rows.map((r) => [r.challengeId, r.userId, r.date, r.remindersSent.plan])).toEqual([
      [q4, kin.id, '2026-10-22', 1],
      [thesis, kin.id, '2026-10-22', 1],
    ])

    // One lock-in covers both: the next slot sends nothing.
    vi.setSystemTime(at('2026-10-22', '11:00', BERLIN))
    await kin.as.mutation(api.challenges.lockInPlan, { date: '2026-10-22', summary: { ...emptySummary(), tasksTotal: 1 } })
    expect(await sweepAt(t, at('2026-10-22', '12:10', BERLIN))).toEqual([])
  })
})
