/**
 * convex/passwordUpgrade.ts
 *
 * The lockout for the old-hash path, kept with Convex Auth 0.0.92's own numbers
 * (`rateLimit.js`: 10 failed attempts an hour, refilled evenly, same
 * `authRateLimits` row). Before the sign-in action checks an old Scrypt hash it
 * reserves one attempt here, in one transaction, so a burst of parallel
 * guesses cannot all pass a "not locked" read before any failure is counted.
 * A wrong guess keeps the reservation (the library's own check then counts it
 * again, and `refundLegacyAttempt` gives that one back, so a wrong guess costs
 * one attempt). A right guess needs no refund: the library's successful
 * sign-in deletes the row.
 */
import { v } from "convex/values"
import { internalMutation } from "./_generated/server"
import type { MutationCtx } from "./_generated/server"
import type { Id } from "./_generated/dataModel"

export const MAX_SIGN_IN_ATTEMPTS_PER_HOUR = 10
const PER_MS = MAX_SIGN_IN_ATTEMPTS_PER_HOUR / (60 * 60 * 1000)

async function state(ctx: MutationCtx, accountId: Id<"authAccounts">) {
  const row = await ctx.db
    .query("authRateLimits")
    .withIndex("identifier", (q) => q.eq("identifier", accountId))
    .unique()
  if (row === null) return { row, left: MAX_SIGN_IN_ATTEMPTS_PER_HOUR }
  const left = Math.min(MAX_SIGN_IN_ATTEMPTS_PER_HOUR, row.attemptsLeft + (Date.now() - row.lastAttemptTime) * PER_MS)
  return { row, left }
}

/** Takes one attempt if any is left. False means locked out: check nothing. */
export const reserveLegacyAttempt = internalMutation({
  args: { accountId: v.id("authAccounts") },
  returns: v.boolean(),
  handler: async (ctx, { accountId }) => {
    const { row, left } = await state(ctx, accountId)
    if (left < 1) return false
    const next = { attemptsLeft: left - 1, lastAttemptTime: Date.now() }
    if (row) await ctx.db.patch(row._id, next)
    else await ctx.db.insert("authRateLimits", { identifier: accountId, ...next })
    return true
  },
})

/** Gives back the attempt the library counted a second time for one wrong guess. */
export const refundLegacyAttempt = internalMutation({
  args: { accountId: v.id("authAccounts") },
  returns: v.null(),
  handler: async (ctx, { accountId }) => {
    const { row, left } = await state(ctx, accountId)
    if (row) await ctx.db.patch(row._id, { attemptsLeft: Math.min(MAX_SIGN_IN_ATTEMPTS_PER_HOUR, left + 1) })
    return null
  },
})
