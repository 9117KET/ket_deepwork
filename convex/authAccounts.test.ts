/**
 * convex/authAccounts.test.ts
 *
 * F1 (docs/features/2026-12-07-first-screen-google-sign-in.md): which user a
 * Google login joins, and "Forgot password?" end to end through the public
 * `auth:signIn` action against a mocked nodemailer.
 * Run with: npm run test:convex
 */
import { convexTest } from 'convex-test'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose'
import { Scrypt } from 'lucia'
import schema from './schema'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { createOrUpdateUser, DISABLED_PASSWORD_SECRET, EMAIL_USES_GOOGLE_MESSAGE } from './_shared/authUsers'
import {
  generateResetCode,
  MAX_RESET_EMAILS_PER_HOUR,
  MAX_RESET_EMAILS_PER_HOUR_TOTAL,
  RESET_BUSY_MESSAGE,
  RESET_LIMIT_MESSAGE,
} from './passwordReset'

const sendMail = vi.fn(async (_mail: { to: string; subject: string; text: string }) => ({ messageId: 'x' }))
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}))

const modules = import.meta.glob('./**/*.*s')
type T = ReturnType<typeof convexTest>

const GOOGLE = { id: 'google', type: 'oidc' }
const googleProfile = (email: string, emailVerified = true) => ({ email, name: 'Kin', emailVerified })

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true })
  process.env.JWT_PRIVATE_KEY = (await exportPKCS8(privateKey)).replace(/\n/g, ' ')
  process.env.JWKS = JSON.stringify({ keys: [{ use: 'sig', ...(await exportJWK(publicKey)) }] })
  process.env.CONVEX_SITE_URL = 'https://test.convex.site'
  process.env.SITE_URL = 'https://deepblock.test'
  // The email module is loaded once here, so a slow first import cannot outlast a test.
  await import('./email')
})

beforeEach(() => {
  sendMail.mockClear()
  process.env.GMAIL_SMTP_USER = 'owner@example.com'
  process.env.GMAIL_SMTP_APP_PASSWORD = 'app-password'
  delete process.env.EMAIL_DELIVERY
})
afterEach(() => {
  vi.useRealTimers()
})

async function passwordUser(t: T, email: string, password = 'old-password-1', verified = false) {
  const secret = await new Scrypt().hash(password)
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email, ...(verified ? { emailVerificationTime: 1 } : {}) })
    const accountId = await ctx.db.insert('authAccounts', { userId, provider: 'password', providerAccountId: email, secret })
    const sessionId = await ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 1e9 })
    await ctx.db.insert('authRefreshTokens', { sessionId, expirationTime: Date.now() + 1e9 })
    return { userId, accountId, sessionId }
  })
}

function googleLogin(t: T, email: string, emailVerified = true, existingUserId: Id<'users'> | null = null) {
  return t.run((ctx) =>
    createOrUpdateUser(ctx, {
      existingUserId,
      type: 'oauth',
      provider: GOOGLE,
      profile: googleProfile(email, emailVerified),
    }),
  )
}

describe('which user a Google login joins', () => {
  test('a new address makes a new, verified user', async () => {
    const t = convexTest(schema, modules)
    const id = await googleLogin(t, 'new@example.com')
    const user = await t.run((ctx) => ctx.db.get(id))
    expect(user?.email).toBe('new@example.com')
    expect(user?.emailVerificationTime).toBeTypeOf('number')
  })

  test('a verified user with the address is joined, as the library does', async () => {
    const t = convexTest(schema, modules)
    const { userId } = await passwordUser(t, 'kin@example.com', 'pw-123456', true)
    expect(await googleLogin(t, 'kin@example.com')).toBe(userId)
  })

  test('an unverified password user is joined, the password stops working and old sessions end', async () => {
    const t = convexTest(schema, modules)
    const { userId, accountId, sessionId } = await passwordUser(t, 'kin@example.com')
    expect(await googleLogin(t, 'kin@example.com')).toBe(userId)
    const state = await t.run(async (ctx) => ({
      account: await ctx.db.get(accountId),
      session: await ctx.db.get(sessionId),
      tokens: await ctx.db.query('authRefreshTokens').collect(),
      users: await ctx.db.query('users').collect(),
    }))
    expect(state.account?.secret).toBe(DISABLED_PASSWORD_SECRET)
    expect(await new Scrypt().verify(DISABLED_PASSWORD_SECRET, 'old-password-1')).toBe(false)
    expect(state.session).toBeNull()
    expect(state.tokens).toHaveLength(0)
    expect(state.users).toHaveLength(1)
    expect(state.users[0].emailVerificationTime).toBeTypeOf('number')
  })

  test('known limit: an old account stored with capitals is not joined, and keeps its password', async () => {
    const t = convexTest(schema, modules)
    const { userId, accountId } = await passwordUser(t, 'Kin@Example.com')
    expect(await googleLogin(t, 'kin@example.com')).not.toBe(userId)
    expect((await t.run((ctx) => ctx.db.get(accountId)))?.secret).not.toBe(DISABLED_PASSWORD_SECRET)
  })

  test('the refusal: an address Google has not verified joins nobody', async () => {
    const t = convexTest(schema, modules)
    const { userId, accountId } = await passwordUser(t, 'kin@example.com')
    const id = await googleLogin(t, 'kin@example.com', false)
    expect(id).not.toBe(userId)
    const account = await t.run((ctx) => ctx.db.get(accountId))
    expect(account?.secret).not.toBe(DISABLED_PASSWORD_SECRET)
  })

  test('the refusal: two unverified users with the address are ambiguous; nothing is joined or disabled', async () => {
    const t = convexTest(schema, modules)
    const a = await passwordUser(t, 'kin@example.com')
    const b = await passwordUser(t, 'kin@example.com')
    const id = await googleLogin(t, 'kin@example.com')
    expect([a.userId, b.userId]).not.toContain(id)
    const accounts = await t.run((ctx) => ctx.db.query('authAccounts').collect())
    expect(accounts.every((x) => x.secret !== DISABLED_PASSWORD_SECRET)).toBe(true)
  })

  test('the refusal: an unverified user without a password account is not joined', async () => {
    const t = convexTest(schema, modules)
    const orphan = await t.run((ctx) => ctx.db.insert('users', { email: 'kin@example.com' }))
    expect(await googleLogin(t, 'kin@example.com')).not.toBe(orphan)
  })

  test('a returning Google login updates its own user', async () => {
    const t = convexTest(schema, modules)
    const id = await googleLogin(t, 'kin@example.com')
    expect(await googleLogin(t, 'kin@example.com', true, id)).toBe(id)
    expect(await t.run((ctx) => ctx.db.query('users').collect())).toHaveLength(1)
  })
})

describe('forgot password', () => {
  const lastCode = () => {
    const mail = sendMail.mock.calls.at(-1)?.[0]
    return mail?.text.match(/\b(\d{8})\b/)?.[1]
  }

  test('codes are 8 digits', () => {
    for (let i = 0; i < 50; i++) expect(generateResetCode()).toMatch(/^\d{8}$/)
  })

  test('a code by email, then a new password signs in and the old one no longer does', async () => {
    const t = convexTest(schema, modules)
    await passwordUser(t, 'kin@example.com', 'old-password-1')
    await t.action(api.auth.signIn, { provider: 'password', params: { flow: 'reset', email: 'kin@example.com' } })
    expect(sendMail).toHaveBeenCalledTimes(1)
    expect(sendMail.mock.calls[0][0].to).toBe('kin@example.com')
    const code = lastCode()
    expect(code).toMatch(/^\d{8}$/)

    const result = await t.action(api.auth.signIn, {
      provider: 'password',
      params: { flow: 'reset-verification', email: 'kin@example.com', code, newPassword: 'new-password-1' },
    })
    expect(result.tokens).toBeTruthy()

    const ok = await t.action(api.auth.signIn, {
      provider: 'password',
      params: { flow: 'signIn', email: 'kin@example.com', password: 'new-password-1' },
    })
    expect(ok.tokens).toBeTruthy()
    await expect(
      t.action(api.auth.signIn, { provider: 'password', params: { flow: 'signIn', email: 'kin@example.com', password: 'old-password-1' } }),
    ).rejects.toThrow()
    // A completed reset proves the address: the user is now verified, so Google joins it.
    const users = await t.run((ctx) => ctx.db.query('users').collect())
    expect(users[0].emailVerificationTime).toBeTypeOf('number')
  })

  test('the refusal: an address with no account sends nothing, and answers like one that has', async () => {
    const t = convexTest(schema, modules)
    const result = await t.action(api.auth.signIn, { provider: 'password', params: { flow: 'reset', email: 'nobody@example.com' } })
    expect(result.tokens ?? null).toBeNull()
    expect(sendMail).not.toHaveBeenCalled()
    expect(await t.run((ctx) => ctx.db.query('passwordResetSends').collect())).toHaveLength(0)
  })

  test('an account made before the lower-case rule is found by the exact spelling', async () => {
    const t = convexTest(schema, modules)
    await passwordUser(t, 'Old.Kin@Example.com')
    await t.action(api.auth.signIn, { provider: 'password', params: { flow: 'reset', email: 'Old.Kin@Example.com' } })
    expect(sendMail).toHaveBeenCalledTimes(1)
    expect(sendMail.mock.calls[0][0].to).toBe('Old.Kin@Example.com')
  })

  test('the refusal: a password sign-up with a Google address is refused, no second user', async () => {
    const t = convexTest(schema, modules)
    await googleLogin(t, 'kin@example.com')
    await expect(
      t.action(api.auth.signIn, { provider: 'password', params: { flow: 'signUp', email: 'kin@example.com', password: 'long-enough-1' } }),
    ).rejects.toThrow(EMAIL_USES_GOOGLE_MESSAGE)
    expect(await t.run((ctx) => ctx.db.query('users').collect())).toHaveLength(1)
  })

  test('the refusal: a wrong code changes nothing', async () => {
    const t = convexTest(schema, modules)
    await passwordUser(t, 'kin@example.com', 'old-password-1')
    await t.action(api.auth.signIn, { provider: 'password', params: { flow: 'reset', email: 'kin@example.com' } })
    const code = lastCode()!
    const wrong = code === '00000000' ? '00000001' : '00000000'
    await expect(
      t.action(api.auth.signIn, {
        provider: 'password',
        params: { flow: 'reset-verification', email: 'kin@example.com', code: wrong, newPassword: 'new-password-1' },
      }),
    ).rejects.toThrow()
    const ok = await t.action(api.auth.signIn, {
      provider: 'password',
      params: { flow: 'signIn', email: 'kin@example.com', password: 'old-password-1' },
    })
    expect(ok.tokens).toBeTruthy()
  })

  test('the refusal: an expired code changes nothing', async () => {
    const t = convexTest(schema, modules)
    await passwordUser(t, 'kin@example.com', 'old-password-1')
    await t.action(api.auth.signIn, { provider: 'password', params: { flow: 'reset', email: 'kin@example.com' } })
    const code = lastCode()!
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('authVerificationCodes').collect()) {
        await ctx.db.patch(row._id, { expirationTime: Date.now() - 1 })
      }
    })
    await expect(
      t.action(api.auth.signIn, {
        provider: 'password',
        params: { flow: 'reset-verification', email: 'kin@example.com', code, newPassword: 'new-password-1' },
      }),
    ).rejects.toThrow()
  })

  test(`the refusal: a ${MAX_RESET_EMAILS_PER_HOUR + 1}th request in an hour is refused with a sentence and the last code still works`, async () => {
    const t = convexTest(schema, modules)
    await passwordUser(t, 'kin@example.com', 'old-password-1')
    for (let i = 0; i < MAX_RESET_EMAILS_PER_HOUR; i++) {
      await t.action(api.auth.signIn, { provider: 'password', params: { flow: 'reset', email: 'kin@example.com' } })
    }
    expect(sendMail).toHaveBeenCalledTimes(MAX_RESET_EMAILS_PER_HOUR)
    const code = lastCode()
    await expect(
      t.action(api.auth.signIn, { provider: 'password', params: { flow: 'reset', email: 'kin@example.com' } }),
    ).rejects.toThrow(RESET_LIMIT_MESSAGE)
    expect(sendMail).toHaveBeenCalledTimes(MAX_RESET_EMAILS_PER_HOUR)
    const result = await t.action(api.auth.signIn, {
      provider: 'password',
      params: { flow: 'reset-verification', email: 'kin@example.com', code, newPassword: 'new-password-1' },
    })
    expect(result.tokens).toBeTruthy()
  })

  test('the address cap is per hour and per address', async () => {
    const t = convexTest(schema, modules)
    await passwordUser(t, 'a@example.com')
    await passwordUser(t, 'b@example.com')
    const now = Date.UTC(2026, 11, 7, 12)
    const claim = (email: string, at = now) => t.mutation(internal.passwordReset.claimResetRequest, { email, now: at })
    for (let i = 0; i < MAX_RESET_EMAILS_PER_HOUR; i++) expect((await claim('a@example.com')).status).toBe('ok')
    expect((await claim('a@example.com')).status).toBe('addressLimit')
    expect((await claim('b@example.com')).status).toBe('ok')
    expect((await claim('a@example.com', now + 60 * 60 * 1000 + 1)).status).toBe('ok')
  })

  test(`the refusal: at most ${MAX_RESET_EMAILS_PER_HOUR_TOTAL} reset emails an hour across the site, and unknown addresses never count`, async () => {
    const t = convexTest(schema, modules)
    const now = Date.UTC(2026, 11, 7, 12)
    await passwordUser(t, 'fresh@example.com')
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_RESET_EMAILS_PER_HOUR_TOTAL; i++) {
        await ctx.db.insert('passwordResetSends', { email: `u${i}@example.com`, sentAt: now - 1000 })
      }
    })
    // Requests for addresses with no account are not recorded, so they cannot fill the cap.
    expect((await t.mutation(internal.passwordReset.claimResetRequest, { email: 'ghost@example.com', now })).status).toBe('noAccount')
    expect((await t.mutation(internal.passwordReset.claimResetRequest, { email: 'fresh@example.com', now })).status).toBe('siteLimit')
    expect(
      (await t.mutation(internal.passwordReset.claimResetRequest, { email: 'fresh@example.com', now: now + 60 * 60 * 1000 })).status,
    ).toBe('ok')
    // Rows older than the hour are cleared, 50 per request, as new ones are written.
    const rows = await t.run((ctx) => ctx.db.query('passwordResetSends').collect())
    expect(rows.length).toBe(MAX_RESET_EMAILS_PER_HOUR_TOTAL - 50 + 1)
    expect(rows.filter((r) => r.email === 'fresh@example.com')).toHaveLength(1)
    expect(RESET_BUSY_MESSAGE).toMatch(/Try again in an hour/)
  })
})

describe('password hashing (fix/password-hash-timeout)', () => {
  const secretOf = (t: T) =>
    t.run(async (ctx) => (await ctx.db.query('authAccounts').collect()).find((a) => a.provider === 'password')?.secret)
  const signIn = (t: T, email: string, password: string) =>
    t.action(api.auth.signIn, { provider: 'password', params: { flow: 'signIn', email, password } })

  test('the native check agrees with lucia on an old Scrypt hash', async () => {
    const t = convexTest(schema, modules)
    const hash = await new Scrypt().hash('old-password-1')
    expect(await t.action(internal.passwordLegacy.verifyLegacyScrypt, { password: 'old-password-1', hash })).toBe(true)
    expect(await t.action(internal.passwordLegacy.verifyLegacyScrypt, { password: 'old-password-2', hash })).toBe(false)
    expect(await t.action(internal.passwordLegacy.verifyLegacyScrypt, { password: 'x', hash: DISABLED_PASSWORD_SECRET })).toBe(false)
  })

  test('a new account is stored with PBKDF2 and signs in', async () => {
    const t = convexTest(schema, modules)
    const up = await t.action(api.auth.signIn, {
      provider: 'password',
      params: { flow: 'signUp', email: 'new@example.com', password: 'long-enough-1' },
    })
    expect(up.tokens).toBeTruthy()
    expect((await secretOf(t))?.startsWith('pbkdf2_sha256$')).toBe(true)
    expect((await signIn(t, 'new@example.com', 'long-enough-1')).tokens).toBeTruthy()
  })

  test('an old Scrypt password still signs in, and is re-hashed with PBKDF2', async () => {
    const t = convexTest(schema, modules)
    await passwordUser(t, 'kin@example.com', 'old-password-1')
    expect((await signIn(t, 'kin@example.com', 'old-password-1')).tokens).toBeTruthy()
    expect((await secretOf(t))?.startsWith('pbkdf2_sha256$')).toBe(true)
    expect((await signIn(t, 'kin@example.com', 'old-password-1')).tokens).toBeTruthy()
  })

  test('the refusal: a wrong password on an old hash changes nothing and is counted', async () => {
    const t = convexTest(schema, modules)
    await passwordUser(t, 'kin@example.com', 'old-password-1')
    const before = await secretOf(t)
    await expect(signIn(t, 'kin@example.com', 'wrong-password-1')).rejects.toThrow()
    expect(await secretOf(t)).toBe(before)
    const limits = await t.run((ctx) => ctx.db.query('authRateLimits').collect())
    expect(limits).toHaveLength(1)
    // One wrong guess costs one attempt, not two.
    expect(limits[0].attemptsLeft).toBeGreaterThan(8.5)
    expect(limits[0].attemptsLeft).toBeLessThanOrEqual(9.01)
  })

  test('the refusal: a burst of parallel guesses on an old hash gets no more than the attempts left', async () => {
    const t = convexTest(schema, modules)
    const { accountId } = await passwordUser(t, 'kin@example.com', 'old-password-1')
    await t.run((ctx) =>
      ctx.db.insert('authRateLimits', { identifier: accountId, attemptsLeft: 2, lastAttemptTime: Date.now() }),
    )
    const reserved = await Promise.all(
      Array.from({ length: 6 }, () => t.mutation(internal.passwordUpgrade.reserveLegacyAttempt, { accountId })),
    )
    expect(reserved.filter(Boolean)).toHaveLength(2)
  })

  test('the refusal: while locked out, even the right old password neither signs in nor is re-hashed', async () => {
    const t = convexTest(schema, modules)
    const { accountId } = await passwordUser(t, 'kin@example.com', 'old-password-1')
    await t.run((ctx) =>
      ctx.db.insert('authRateLimits', { identifier: accountId, attemptsLeft: 0, lastAttemptTime: Date.now() }),
    )
    const before = await secretOf(t)
    await expect(signIn(t, 'kin@example.com', 'old-password-1')).rejects.toThrow()
    expect(await secretOf(t)).toBe(before)
  })

  test('the refusal: a Google-claimed account (disabled marker) never signs in by password', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'g@example.com' })
      await ctx.db.insert('authAccounts', {
        userId,
        provider: 'password',
        providerAccountId: 'g@example.com',
        secret: DISABLED_PASSWORD_SECRET,
      })
    })
    await expect(signIn(t, 'g@example.com', DISABLED_PASSWORD_SECRET)).rejects.toThrow()
  })
})
