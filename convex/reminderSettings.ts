/**
 * convex/reminderSettings.ts
 *
 * The daily "plan your day" email for anyone outside a challenge. Every public
 * function acts on the caller only: the user comes from the identity, never
 * from an argument. The send itself is the cron's (`reminders.sweep`), which
 * claims through `claimPersonalReminders` before it sends, so a crash or a
 * failed send never doubles an email.
 *
 * Rules: `_shared/personalReminders.ts`. Feature record:
 * docs/features/2026-12-19-personal-reminders.md.
 */

import { ConvexError, v } from "convex/values"
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import type { Doc } from "./_generated/dataModel"
import { getUserId } from "./_shared/auth"
import { isValidTimezone, localDateAndMinutes } from "./_shared/challengeReminders"
import {
  DEFAULT_FALLBACK_TIME,
  isHhmm,
  personalReminderDue,
  sendMinutes,
  shiftIsoDay,
  usualPlanMinutes,
  withPlannedStamp,
} from "./_shared/personalReminders"

const REMINDER_ERROR_CODE = "reminders"
/** `lastSeenAt` is refreshed at most this often, so an app open is usually a read only. */
const SEEN_REFRESH_MS = 60 * 60 * 1000
/** A bound on one sweep; far above today's user count. */
const MAX_ENABLED_PER_SWEEP = 500
/** Memberships read to decide whether a challenge covers the day. */
const MAX_MEMBERSHIPS_READ = 50

function fail(message: string): never {
  throw new ConvexError({ code: REMINDER_ERROR_CODE, message })
}

async function requireUser(ctx: QueryCtx | MutationCtx): Promise<string> {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) throw new Error("Not authenticated")
  return getUserId(identity.subject)
}

function checkTimezone(timezone: string): string {
  if (timezone.length > 64 || !isValidTimezone(timezone)) fail("That timezone isn't one we know")
  return timezone
}

async function rowOf(ctx: QueryCtx | MutationCtx, userId: string): Promise<Doc<"reminderSettings"> | null> {
  return await ctx.db
    .query("reminderSettings")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique()
}

/**
 * Called on every app open by a signed-in client. Makes the row, switched on,
 * the first time; afterwards only keeps the timezone and `lastSeenAt` fresh.
 * It never changes `enabled`, so switching off sticks.
 */
export const touch = mutation({
  args: { timezone: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx)
    const timezone = checkTimezone(args.timezone)
    const now = Date.now()
    const row = await rowOf(ctx, userId)
    if (!row) {
      await ctx.db.insert("reminderSettings", {
        userId,
        enabled: true,
        fallbackTime: DEFAULT_FALLBACK_TIME,
        timezone,
        lastSeenAt: now,
        plannedAt: [],
        unsubscribeToken: crypto.randomUUID(),
      })
      return null
    }
    if (row.timezone !== timezone || now - row.lastSeenAt > SEEN_REFRESH_MS) {
      await ctx.db.patch(row._id, { timezone, lastSeenAt: now })
    }
    return null
  },
})

/** The caller's setting and the send time it gives today; null before the first `touch`. */
export const mySettings = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUser(ctx)
    const row = await rowOf(ctx, userId)
    if (!row) return null
    const today = localDateAndMinutes(Date.now(), row.timezone).date
    const usual = usualPlanMinutes(row.plannedAt, row.timezone, today)
    return {
      enabled: row.enabled,
      fallbackTime: row.fallbackTime,
      usualMinutes: usual,
      sendMinutes: sendMinutes(usual, row.fallbackTime),
    }
  },
})

/** Switch on or off, or change the fallback time. Makes the row if `touch` never ran. */
export const update = mutation({
  args: {
    timezone: v.string(),
    enabled: v.optional(v.boolean()),
    fallbackTime: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx)
    const timezone = checkTimezone(args.timezone)
    if (args.fallbackTime !== undefined && !isHhmm(args.fallbackTime)) fail("Pick a time like 08:00")
    const now = Date.now()
    const row = await rowOf(ctx, userId)
    if (!row) {
      await ctx.db.insert("reminderSettings", {
        userId,
        enabled: args.enabled ?? true,
        fallbackTime: args.fallbackTime ?? DEFAULT_FALLBACK_TIME,
        timezone,
        lastSeenAt: now,
        plannedAt: [],
        unsubscribeToken: crypto.randomUUID(),
      })
      return null
    }
    await ctx.db.patch(row._id, {
      timezone,
      lastSeenAt: now,
      ...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
      ...(args.fallbackTime !== undefined ? { fallbackTime: args.fallbackTime } : {}),
    })
    return null
  },
})

/**
 * The client saw the first task land on `date`. The time is the server's, never
 * the client's. Only while reminders are on, only the caller's local today or
 * tomorrow, once per date; the newest 14 stamps are kept.
 */
export const markPlanned = mutation({
  args: { date: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx)
    const row = await rowOf(ctx, userId)
    // Stamps are kept only while reminders are on, as the design says.
    if (!row || !row.enabled) return null
    const now = Date.now()
    const today = localDateAndMinutes(now, row.timezone).date
    if (args.date !== today && args.date !== shiftIsoDay(today, 1)) fail("Only today or tomorrow can be marked as planned")
    const next = withPlannedStamp(row.plannedAt, { date: args.date, at: now })
    // Planning is using the app: a tab left open for weeks still counts as seen.
    if (next !== row.plannedAt) await ctx.db.patch(row._id, { plannedAt: next, lastSeenAt: now })
    return null
  },
})

/**
 * The email's "switch off" link, for someone who is not signed in. The token is
 * the only credential: random, one per user, and it can do one thing only,
 * switch that user's email off. The page asks for a tap first, so a mail
 * scanner that follows the link switches nothing off.
 */
export const switchOffByToken = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    if (args.token.length < 16 || args.token.length > 64) return { ok: false as const }
    const row = await ctx.db
      .query("reminderSettings")
      .withIndex("by_unsubscribeToken", (q) => q.eq("unsubscribeToken", args.token))
      .unique()
    if (!row) return { ok: false as const }
    if (row.enabled) await ctx.db.patch(row._id, { enabled: false })
    return { ok: true as const }
  },
})

export interface DuePersonalReminder {
  /** For the email's sign-in-free "switch off" link. */
  unsubscribeToken: string
  to: string
  localDate: string
  usualMinutes: number | null
  sendMinutes: number
}

async function dayHasTask(ctx: MutationCtx, userId: string, date: string): Promise<boolean> {
  const day = await ctx.db
    .query("plannerDays")
    .withIndex("by_user_date", (q) => q.eq("userId", userId).eq("date", date))
    .unique()
  return (day?.tasks.length ?? 0) > 0
}

/**
 * True when a challenge the user is in runs on `localDate`. An upcoming season
 * (status active, not started) does not count: it sends nothing yet, so the
 * personal email carries on until its first day.
 */
async function inRunningChallenge(ctx: MutationCtx, userId: string, localDate: string): Promise<boolean> {
  const rows = await ctx.db
    .query("challengeMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(MAX_MEMBERSHIPS_READ)
  for (const me of rows) {
    if (me.leftAt !== undefined) continue
    const challenge = await ctx.db.get(me.challengeId)
    if (challenge?.status === "active" && challenge.startDate <= localDate && localDate <= challenge.endDate) return true
  }
  return false
}

async function emailOf(ctx: MutationCtx, userId: string): Promise<string | null> {
  const id = ctx.db.normalizeId("users", userId)
  return id ? ((await ctx.db.get(id))?.email ?? null) : null
}

/**
 * Decides and records in one transaction: a row whose email is handed back is
 * already marked handled for the day. A day that turns out planned, covered by
 * a running challenge, or without an address is marked handled too, so each
 * user costs the expensive reads at most once a day.
 */
export const claimPersonalReminders = internalMutation({
  args: { nowMs: v.number() },
  handler: async (ctx, args): Promise<DuePersonalReminder[]> => {
    const rows = await ctx.db
      .query("reminderSettings")
      .withIndex("by_enabled", (q) => q.eq("enabled", true))
      .take(MAX_ENABLED_PER_SWEEP)
    const due: DuePersonalReminder[] = []
    for (const row of rows) {
      const decision = personalReminderDue(row, args.nowMs)
      if (!decision) continue
      await ctx.db.patch(row._id, { handledDate: decision.localDate })
      if (await dayHasTask(ctx, row.userId, decision.localDate)) continue
      if (await inRunningChallenge(ctx, row.userId, decision.localDate)) continue
      const to = await emailOf(ctx, row.userId)
      if (!to) continue
      // Rows made before tokens existed get one on their first email.
      let unsubscribeToken = row.unsubscribeToken
      if (!unsubscribeToken) {
        unsubscribeToken = crypto.randomUUID()
        await ctx.db.patch(row._id, { unsubscribeToken })
      }
      due.push({ to, unsubscribeToken, ...decision })
    }
    return due
  },
})
