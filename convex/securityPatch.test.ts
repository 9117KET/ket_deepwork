/**
 * convex/securityPatch.test.ts
 *
 * Refusals added on 29 Nov 2026 (docs/SECURITY_BASELINE.md S1, S2, S3):
 * sign-up stores one canonical address, admin is an exact match, mail goes to
 * exactly one address, and planner writes are bounded on the server.
 * Run with: npm run test:convex
 */
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import schema from './schema'
import { api, internal } from './_generated/api'
import { MAX_DAY_BYTES, MAX_DAYS_PER_CALL } from './_shared/plannerLimits'
import { signUpProfile } from './_shared/signUpProfile'

const sendMail = vi.fn(async () => ({ messageId: 'x' }))
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}))

const modules = import.meta.glob('./**/*.*s')
type T = ReturnType<typeof convexTest>

async function user(t: T, email: string) {
  const id = await t.run(async (ctx) => ctx.db.insert('users', { email }))
  return t.withIdentity({ subject: `${id}|s1` })
}

const day = (date: string, extra: Record<string, unknown> = {}) => ({ date, tasks: [], deepWorkSessions: [], ...extra })

beforeEach(() => {
  sendMail.mockClear()
  process.env.GMAIL_SMTP_USER = 'owner@example.com'
  process.env.GMAIL_SMTP_APP_PASSWORD = 'app-password'
  delete process.env.EMAIL_DELIVERY
})
afterEach(() => {
  delete process.env.ADMIN_EMAILS
})

describe('S1: sign-up and admin', () => {
  test('a new account must use one canonical address; signing in is left alone', () => {
    expect(signUpProfile({ flow: 'signUp', email: 'kin@example.com' })).toEqual({ email: 'kin@example.com' })
    expect(() => signUpProfile({ flow: 'signUp', email: 'Kin@Example.com' })).toThrow(/lower case/)
    expect(() => signUpProfile({ flow: 'signUp', email: ' kin@example.com' })).toThrow(/one valid email/)
    expect(() => signUpProfile({ flow: 'signUp', email: 'a@x.com, b@y.com' })).toThrow(/one valid email/)
    expect(() => signUpProfile({ flow: 'signUp' })).toThrow(/one valid email/)
    // An account made before the rule keeps signing in with the string it was made with.
    expect(signUpProfile({ flow: 'signIn', email: 'Old.Account@Example.com' })).toEqual({ email: 'Old.Account@Example.com' })
  })

  test('the public signIn action refuses a list of addresses at sign-up', async () => {
    const t = convexTest(schema, modules)
    await expect(
      t.action(api.auth.signIn, { provider: 'password', params: { flow: 'signUp', email: 'a@x.com, b@y.com', password: 'long-enough-1' } }),
    ).rejects.toThrow(/one valid email/)
    expect(await t.run(async (ctx) => ctx.db.query('users').collect())).toHaveLength(0)
  })

  test('a case or space variant of the admin address is not an admin', async () => {
    const t = convexTest(schema, modules)
    process.env.ADMIN_EMAILS = 'Admin@Example.com'
    const real = await user(t, 'admin@example.com')
    const upper = await user(t, 'ADMIN@example.com')
    const spaced = await user(t, ' admin@example.com')
    expect(await real.query(api.challenges.adminStatus, {})).toEqual({ isAdmin: true })
    expect(await upper.query(api.challenges.adminStatus, {})).toEqual({ isAdmin: false })
    expect(await spaced.query(api.challenges.adminStatus, {})).toEqual({ isAdmin: false })
    await expect(upper.query(api.challenges.adminListChallenges, {})).rejects.toThrow()
    await expect(spaced.query(api.challenges.adminListChallenges, {})).rejects.toThrow()
  })
})

describe('S2: one recipient per email', () => {
  test('a list, a display name or a blank is never sent', async () => {
    const t = convexTest(schema, modules)
    for (const to of ['a@x.com, b@y.com', 'Kin <kin@example.com>', 'a@x.com b@y.com', '']) {
      await expect(t.action(internal.email.sendEmail, { to, subject: 's', text: 't' })).rejects.toThrow(/not one email address/)
    }
    expect(sendMail).not.toHaveBeenCalled()
  })

  test('one address is sent', async () => {
    const t = convexTest(schema, modules)
    await t.action(internal.email.sendEmail, { to: 'kin@example.com', subject: 's', text: 't' })
    expect(sendMail).toHaveBeenCalledTimes(1)
  })
})

describe('S3: planner writes are bounded on the server', () => {
  test('signed out is refused', async () => {
    const t = convexTest(schema, modules)
    await expect(t.mutation(api.plannerDays.upsert, day('2026-11-29'))).rejects.toThrow('Not authenticated')
    await expect(t.mutation(api.plannerDays.upsertMany, { days: [day('2026-11-29')] })).rejects.toThrow('Not authenticated')
  })

  test('an honest day and an honest batch are stored', async () => {
    const t = convexTest(schema, modules)
    const kin = await user(t, 'kin@example.com')
    await kin.mutation(api.plannerDays.upsert, day('2026-11-29', { tasks: [{ id: 't1', title: 'Write' }] }))
    const batch = Array.from({ length: MAX_DAYS_PER_CALL }, (_, i) => day(`2026-10-${String(i + 1).padStart(2, '0')}`))
    await kin.mutation(api.plannerDays.upsertMany, { days: batch })
    expect(await t.run(async (ctx) => ctx.db.query('plannerDays').collect())).toHaveLength(MAX_DAYS_PER_CALL + 1)
  })

  test('a date that is not a real, plausible day is refused and nothing is written', async () => {
    const t = convexTest(schema, modules)
    const kin = await user(t, 'kin@example.com')
    for (const date of ['junk', '2026-13-05', '2026-02-30', '26-11-29', '1999-01-01', '9999-01-01', '2026-11-29x']) {
      await expect(kin.mutation(api.plannerDays.upsert, day(date)), date).rejects.toThrow(/not a day/)
    }
    expect(await t.run(async (ctx) => ctx.db.query('plannerDays').collect())).toHaveLength(0)
  })

  test('a batch skips the days it cannot hold and stores the rest, so one bad day never stalls a sync', async () => {
    const t = convexTest(schema, modules)
    const kin = await user(t, 'kin@example.com')
    const huge = day('2026-11-27', { tasks: [{ id: 't1', title: 'x'.repeat(MAX_DAY_BYTES) }] })
    const result = await kin.mutation(api.plannerDays.upsertMany, { days: [day('2026-11-28'), day('2026-13-05'), huge, day('2026-11-29')] })
    expect(result).toEqual({ skipped: ['2026-13-05', '2026-11-27'] })
    const stored = await t.run(async (ctx) => ctx.db.query('plannerDays').collect())
    expect(stored.map((d) => d.date).sort()).toEqual(['2026-11-28', '2026-11-29'])
  })

  test('more days than one sync sends are refused', async () => {
    const t = convexTest(schema, modules)
    const kin = await user(t, 'kin@example.com')
    const days = Array.from({ length: MAX_DAYS_PER_CALL + 1 }, (_, i) => day(`2026-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, '0')}`))
    await expect(kin.mutation(api.plannerDays.upsertMany, { days })).rejects.toThrow(/at most/)
    expect(await t.run(async (ctx) => ctx.db.query('plannerDays').collect())).toHaveLength(0)
  })

  test('an oversized day is refused', async () => {
    const t = convexTest(schema, modules)
    const kin = await user(t, 'kin@example.com')
    const huge = day('2026-11-29', { tasks: [{ id: 't1', title: 'x'.repeat(MAX_DAY_BYTES) }] })
    await expect(kin.mutation(api.plannerDays.upsert, huge)).rejects.toThrow(/too large/)
    expect(await t.run(async (ctx) => ctx.db.query('plannerDays').collect())).toHaveLength(0)
  })

  test('oversized settings are refused', async () => {
    const t = convexTest(schema, modules)
    const kin = await user(t, 'kin@example.com')
    await expect(kin.mutation(api.userSettings.upsert, { oneThingData: { blob: 'x'.repeat(300_000) } })).rejects.toThrow(/too large/)
    await kin.mutation(api.userSettings.upsert, { deepWorkGoalHours: 20 })
  })
})
