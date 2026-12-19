import Google from "@auth/core/providers/google"
import { convexAuth, modifyAccountCredentials, retrieveAccount } from "@convex-dev/auth/server"
import { Password } from "@convex-dev/auth/providers/Password"
import { signUpProfile } from "./_shared/signUpProfile"
import { createOrUpdateUser } from "./_shared/authUsers"
import { gateResetRequest, ResetCode } from "./passwordReset"
import type { GenericActionCtx } from "convex/server"
import type { DataModel, Id } from "./_generated/dataModel"
import { internal } from "./_generated/api"
import { hashPassword, isLegacyScryptHash, verifyPassword } from "./_shared/passwordHash"

// Password: `profile` holds a new account to one canonical email address (see
// `_shared/signUpProfile.ts`); `reset` mails an 8-digit code (`passwordReset.ts`).
// Email is still not verified at sign-up (baseline S8); a completed reset
// verifies it. A reset request passes `gateResetRequest` first, because the
// library saves a new code (cancelling the last) before any send-time check.
//
// Hashing: PBKDF2 (`_shared/passwordHash.ts`), because the default Scrypt runs
// past the 1-second mutation limit. An account still holding a Scrypt hash is
// checked in the sign-in action (`passwordLegacy.ts`, native scrypt) and, on a
// match, re-hashed before the library's own check runs. On no match the
// library's check refuses the old hash, so the failed attempt is still counted
// and the lockout after repeated failures still applies.
//
// Google: identity scopes only (openid, email, profile), separate from the
// Calendar connection in `calendar.ts`. Env: AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET.
// `emailVerified` is Google's own flag, never assumed. Which user a Google
// login joins is decided in `_shared/authUsers.ts`.
type Authorize = NonNullable<ReturnType<typeof Password>["authorize"]>

/**
 * `Password(...)` keeps its real config, `authorize` included, under an
 * internal `options` key that Convex Auth (0.0.92) merges over the provider
 * when it loads it; a top-level `authorize` would be ignored. So the gate wraps
 * `options.authorize`.
 */
/** Longer than any real password; keeps one guess from costing a large scrypt input. */
const MAX_LEGACY_PASSWORD_LENGTH = 256

/**
 * Returns the account whose attempt was reserved for a wrong guess, so the
 * caller can give back the second count the library adds; null otherwise.
 */
async function upgradeLegacyPassword(
  ctx: GenericActionCtx<DataModel>,
  email: unknown,
  password: unknown,
): Promise<Id<"authAccounts"> | null> {
  if (typeof email !== "string" || typeof password !== "string" || email === "") return null
  if (password.length > MAX_LEGACY_PASSWORD_LENGTH) return null
  let found: Awaited<ReturnType<typeof retrieveAccount>>
  try {
    // No secret given, so this only looks the account up; it checks nothing.
    found = await retrieveAccount(ctx, { provider: "password", account: { id: email } })
  } catch {
    return null // no such account: the library's own check says so
  }
  const stored = typeof found.account.secret === "string" ? found.account.secret : undefined
  if (!isLegacyScryptHash(stored)) return null
  const accountId = found.account._id
  // One attempt reserved atomically before the guess; locked out means no guess.
  if (!(await ctx.runMutation(internal.passwordUpgrade.reserveLegacyAttempt, { accountId }))) return null
  const ok = await ctx.runAction(internal.passwordLegacy.verifyLegacyScrypt, { password, hash: stored })
  if (!ok) return accountId
  await modifyAccountCredentials(ctx, { provider: "password", account: { id: email, secret: password } })
  return null
}

function withResetGate(provider: ReturnType<typeof Password>): ReturnType<typeof Password> {
  const options = (provider as unknown as { options: { authorize: Authorize } }).options
  const authorizePassword = options.authorize
  const authorize: Authorize = async (params, ctx) => {
    if (params.flow === "signIn") {
      const actionCtx = ctx as unknown as GenericActionCtx<DataModel>
      const wrongGuess = await upgradeLegacyPassword(actionCtx, params.email, params.password)
      if (wrongGuess !== null) {
        try {
          return await authorizePassword(params, ctx)
        } finally {
          await actionCtx.runMutation(internal.passwordUpgrade.refundLegacyAttempt, { accountId: wrongGuess })
        }
      }
    }
    if (params.flow !== "reset") return authorizePassword(params, ctx)
    const email = await gateResetRequest(ctx as unknown as GenericActionCtx<DataModel>, params.email)
    if (email === null) return null
    return authorizePassword({ ...params, email }, ctx)
  }
  return { ...provider, options: { ...options, authorize } } as unknown as ReturnType<typeof Password>
}

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    withResetGate(
      Password({
        profile: signUpProfile,
        reset: ResetCode,
        crypto: { hashSecret: hashPassword, verifySecret: verifyPassword },
      }),
    ),
    Google({
      profile(google) {
        return {
          id: google.sub,
          name: google.name ?? undefined,
          email: typeof google.email === "string" ? google.email.trim().toLowerCase() : undefined,
          image: google.picture ?? undefined,
          emailVerified: google.email_verified === true,
        }
      },
    }),
  ],
  callbacks: {
    // The library's types allow any data model; ours is the generated one.
    createOrUpdateUser: (ctx, args) =>
      createOrUpdateUser(ctx as never, args as unknown as Parameters<typeof createOrUpdateUser>[1]),
  },
})
