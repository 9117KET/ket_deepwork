/**
 * convex/passwordReset.ts
 *
 * "Forgot password?": the Password provider's `reset` option, plus the gate
 * `convex/auth.ts` runs before Convex Auth sees a reset request.
 *
 * Why a gate in front: the library saves a new code (deleting the last one)
 * before it calls `sendVerificationRequest`, so a limit applied at send time
 * would still cancel the code already in someone's inbox. The gate decides
 * first, in one mutation (`claimResetRequest`):
 * - no password account for the address: nothing is saved, nothing is sent,
 *   and the request returns as if it had worked, so the screen never says
 *   whether an account exists;
 * - more than `MAX_RESET_EMAILS_PER_HOUR` for the address: refused with a
 *   sentence; the code already sent keeps working;
 * - more than `MAX_RESET_EMAILS_PER_HOUR_TOTAL` across the site: refused with
 *   a sentence. Every mail leaves from one Gmail account whose daily limit the
 *   challenge reminders share; the cap is set high enough that filling it
 *   takes dozens of throwaway accounts.
 *
 * The code is 8 digits and lives 15 minutes. Wrong codes count against the
 * library's sign-in rate limit for the address (10 an hour).
 *
 * Mail goes through `email.sendEmail` (Gmail SMTP), so `EMAIL_DELIVERY=off` on
 * dev turns it into a log line; dev also logs the code itself, never prod.
 */

import { Email } from "@convex-dev/auth/providers/Email"
import { ConvexError, v } from "convex/values"
import type { GenericActionCtx } from "convex/server"
import { internal } from "./_generated/api"
import type { DataModel } from "./_generated/dataModel"
import { internalMutation } from "./_generated/server"
import { isSingleEmailAddress } from "./_shared/emailAddress"

export const RESET_CODE_MAX_AGE_S = 15 * 60
export const MAX_RESET_EMAILS_PER_HOUR = 3
export const MAX_RESET_EMAILS_PER_HOUR_TOTAL = 100
const HOUR_MS = 60 * 60 * 1000

/** Eight digits from the platform's CSPRNG, without modulo bias worth speaking of (2^32 range). */
export function generateResetCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000
  return n.toString().padStart(8, "0")
}

export function resetEmailText(code: string, siteUrl: string | undefined): { subject: string; text: string } {
  return {
    subject: `Your Deepblock code: ${code}`,
    text: [
      `Your code to set a new Deepblock password is ${code}.`,
      "",
      "It works for 15 minutes. If you did not ask for it, ignore this email; your password stays as it is.",
      ...(siteUrl ? ["", siteUrl] : []),
    ].join("\n"),
  }
}

export type ResetClaim =
  | { status: "ok"; email: string }
  | { status: "noAccount" | "addressLimit" | "siteLimit" }

/**
 * Whether a reset may go ahead, recorded in the same transaction. The address
 * is tried as typed lower case first, then exactly as typed (accounts made
 * before 29 Nov 2026 are keyed on the string used then).
 */
export const claimResetRequest = internalMutation({
  args: { email: v.string(), now: v.optional(v.number()) },
  returns: v.union(
    v.object({ status: v.literal("ok"), email: v.string() }),
    v.object({ status: v.union(v.literal("noAccount"), v.literal("addressLimit"), v.literal("siteLimit")) }),
  ),
  handler: async (ctx, args): Promise<ResetClaim> => {
    const now = args.now ?? Date.now()
    let email: string | null = null
    for (const spelling of [...new Set([args.email.trim().toLowerCase(), args.email])]) {
      const account = await ctx.db
        .query("authAccounts")
        .withIndex("providerAndAccountId", (q) => q.eq("provider", "password").eq("providerAccountId", spelling))
        .unique()
      if (account) {
        email = spelling
        break
      }
    }
    if (email === null || !isSingleEmailAddress(email)) return { status: "noAccount" }

    const stale = await ctx.db
      .query("passwordResetSends")
      .withIndex("by_sentAt", (q) => q.lte("sentAt", now - HOUR_MS))
      .take(50)
    for (const row of stale) await ctx.db.delete(row._id)

    const forAddress = await ctx.db
      .query("passwordResetSends")
      .withIndex("by_email_and_sentAt", (q) => q.eq("email", email).gt("sentAt", now - HOUR_MS))
      .take(MAX_RESET_EMAILS_PER_HOUR)
    if (forAddress.length >= MAX_RESET_EMAILS_PER_HOUR) return { status: "addressLimit" }
    const total = await ctx.db
      .query("passwordResetSends")
      .withIndex("by_sentAt", (q) => q.gt("sentAt", now - HOUR_MS))
      .take(MAX_RESET_EMAILS_PER_HOUR_TOTAL)
    if (total.length >= MAX_RESET_EMAILS_PER_HOUR_TOTAL) return { status: "siteLimit" }

    await ctx.db.insert("passwordResetSends", { email, sentAt: now })
    return { status: "ok", email }
  },
})

export const RESET_LIMIT_MESSAGE =
  "Three codes were sent to this address in the last hour. Use the newest one, or try again in an hour."
export const RESET_BUSY_MESSAGE = "Too many password resets right now. Try again in an hour."

/**
 * Runs before Convex Auth handles `flow: "reset"`. Returns the address to
 * reset under, or null when there is nothing to do (no account: the caller
 * answers as if a code were sent). Throws a sentence over a limit.
 */
export async function gateResetRequest(ctx: GenericActionCtx<DataModel>, email: unknown): Promise<string | null> {
  if (typeof email !== "string" || email.length > 320) return null
  const claim = await ctx.runMutation(internal.passwordReset.claimResetRequest, { email })
  if (claim.status === "ok") return claim.email
  if (claim.status === "noAccount") return null
  throw new ConvexError({
    code: "resetLimit",
    message: claim.status === "addressLimit" ? RESET_LIMIT_MESSAGE : RESET_BUSY_MESSAGE,
  })
}

export const ResetCode = Email({
  id: "password-reset",
  maxAge: RESET_CODE_MAX_AGE_S,
  async generateVerificationToken() {
    return generateResetCode()
  },
  async sendVerificationRequest(params, rawCtx?: unknown) {
    // Convex Auth passes the action context second (untyped in 0.0.92).
    const ctx = rawCtx as GenericActionCtx<DataModel> | undefined
    if (!ctx) throw new Error("Password reset needs the action context")
    const email = params.identifier
    // `gateResetRequest` has already checked and recorded this request.
    if (!isSingleEmailAddress(email)) return
    if (process.env.EMAIL_DELIVERY === "off") {
      console.log("[password-reset] EMAIL_DELIVERY=off; dev code:", params.token)
    }
    const { subject, text } = resetEmailText(params.token, process.env.SITE_URL)
    await ctx.runAction(internal.email.sendEmail, { to: email, subject, text })
  },
})
