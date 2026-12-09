/**
 * convex/_shared/authUsers.ts
 *
 * Which user a sign-in belongs to. Convex Auth's `createOrUpdateUser` callback;
 * it replaces the library's default (0.0.92, `implementation/users.js`), which
 * this reproduces line for line except for one case.
 *
 * The library links a new login to an existing user only when that user's
 * email is verified. Password accounts here were never verified (baseline S8),
 * so a person who signed up with a password and later taps "Continue with
 * Google" would get a second, empty user under the same address: their
 * planner, challenges and history would seem to have vanished.
 *
 * The one case: a Google login whose address Google has verified, and exactly
 * one unverified user with that address who holds a password account. Google
 * has just proved the address belongs to this person; the password never did.
 * So the login joins that user, and the password is switched off and every
 * open session of that user ends. That closes the pre-account hijack: someone
 * who registered a password under another person's address cannot keep a way
 * in once the real owner arrives. The owner gets their password back through
 * "Forgot password?", which mails a code to the address they now own.
 *
 * The other order is refused: a password sign-up with an address that already
 * belongs to a verified user (in practice a Google user) would otherwise make a
 * second, empty user, because password sign-ups never link. The person is told
 * to use Google instead.
 */

import { ConvexError } from "convex/values"
import type { GenericMutationCtx } from "convex/server"
import type { DataModel, Id } from "../_generated/dataModel"

type Ctx = GenericMutationCtx<DataModel>

/** Not a Scrypt hash (no colon), so lucia rejects every password against it without throwing. */
export const DISABLED_PASSWORD_SECRET = "disabled-after-google-sign-in"

export const EMAIL_USES_GOOGLE_MESSAGE = "This address already has an account through Google. Use Continue with Google."

export interface CreateOrUpdateUserArgs {
  existingUserId: Id<"users"> | null
  type: string
  provider: { id: string; type: string; allowDangerousEmailAccountLinking?: boolean }
  profile: Record<string, unknown> & {
    email?: string
    phone?: string
    emailVerified?: boolean
    phoneVerified?: boolean
  }
  shouldLinkViaEmail?: boolean
  shouldLinkViaPhone?: boolean
}

export async function createOrUpdateUser(ctx: Ctx, args: CreateOrUpdateUserArgs): Promise<Id<"users">> {
  const { emailVerified: profileEmailVerified, phoneVerified: profilePhoneVerified, ...profile } = args.profile
  const isOAuth = args.provider.type === "oauth" || args.provider.type === "oidc"
  const emailVerified =
    profileEmailVerified ?? (isOAuth && args.provider.allowDangerousEmailAccountLinking !== false)
  const phoneVerified = profilePhoneVerified ?? false
  const shouldLinkViaEmail = args.shouldLinkViaEmail || emailVerified || args.provider.type === "email"
  const shouldLinkViaPhone = args.shouldLinkViaPhone || phoneVerified || args.provider.type === "phone"

  let userId: Id<"users"> | null = args.existingUserId
  if (userId === null && args.provider.id === "password" && typeof profile.email === "string") {
    if ((await uniqueVerifiedUser(ctx, "email", profile.email)) !== null) {
      throw new ConvexError({ code: "emailUsesGoogle", message: EMAIL_USES_GOOGLE_MESSAGE })
    }
  }
  if (userId === null) {
    const byEmail =
      typeof profile.email === "string" && shouldLinkViaEmail ? await uniqueVerifiedUser(ctx, "email", profile.email) : null
    const byPhone =
      typeof profile.phone === "string" && shouldLinkViaPhone ? await uniqueVerifiedUser(ctx, "phone", profile.phone) : null
    if (byEmail !== null && byPhone !== null) userId = null
    else userId = byEmail ?? byPhone

    if (userId === null && isOAuth && emailVerified === true && typeof profile.email === "string") {
      userId = await claimUnverifiedPasswordUser(ctx, profile.email)
    }
  }

  const userData = {
    ...(emailVerified ? { emailVerificationTime: Date.now() } : null),
    ...(phoneVerified ? { phoneVerificationTime: Date.now() } : null),
    ...profile,
  }
  if (userId !== null) {
    await ctx.db.patch(userId, userData)
    return userId
  }
  return await ctx.db.insert("users", userData)
}

async function uniqueVerifiedUser(ctx: Ctx, field: "email" | "phone", value: string): Promise<Id<"users"> | null> {
  const users =
    field === "email"
      ? await ctx.db
          .query("users")
          .withIndex("email", (q) => q.eq("email", value))
          .filter((q) => q.neq(q.field("emailVerificationTime"), undefined))
          .take(2)
      : await ctx.db
          .query("users")
          .withIndex("phone", (q) => q.eq("phone", value))
          .filter((q) => q.neq(q.field("phoneVerificationTime"), undefined))
          .take(2)
  return users.length === 1 ? users[0]._id : null
}

/**
 * The single unverified user with this address who has a password account, or
 * null. The match is exact on the lower-case address Google gives: an account
 * made before sign-ups were held to lower case (29 Nov 2026) and stored with
 * capitals is not found, and that person gets a new user instead (the index
 * cannot match case-insensitively). More than one candidate is ambiguous and
 * links nothing.
 */
async function claimUnverifiedPasswordUser(ctx: Ctx, email: string): Promise<Id<"users"> | null> {
  const candidates = new Map<Id<"users">, Id<"authAccounts">>()
  const users = await ctx.db
    .query("users")
    .withIndex("email", (q) => q.eq("email", email))
    .take(3)
  for (const user of users) {
    if (user.emailVerificationTime !== undefined) continue
    const password = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) => q.eq("userId", user._id).eq("provider", "password"))
      .unique()
    if (password) candidates.set(user._id, password._id)
  }
  if (candidates.size !== 1) return null
  const [[userId, passwordAccountId]] = [...candidates]
  await ctx.db.patch(passwordAccountId, { secret: DISABLED_PASSWORD_SECRET })
  await endSessions(ctx, userId)
  return userId
}

async function endSessions(ctx: Ctx, userId: Id<"users">): Promise<void> {
  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", (q) => q.eq("userId", userId))
    .collect()
  for (const session of sessions) {
    const tokens = await ctx.db
      .query("authRefreshTokens")
      .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
      .collect()
    for (const token of tokens) await ctx.db.delete(token._id)
    await ctx.db.delete(session._id)
  }
}
