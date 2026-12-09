/**
 * convex/challengesInternal.ts — what the reminder cron needs.
 *
 * `claimDueReminders` decides and records in one transaction, before any
 * email is attempted: a send that fails costs one reminder, a send that is
 * recorded twice would cost the member's trust. The cron never overlaps
 * itself (Convex skips a tick while the previous run is still going).
 */

import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server"
import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import { emptySummary } from "./_shared/challengeValidators"
import { reminderDecision, localDateAndMinutes, type ReminderKind } from "./_shared/challengeReminders"
import {
  CLOSE_AFTER_DAYS,
  countableDates,
  inactivityDecision,
  inactivityFrom,
  inactivityJudgeable,
  missedRun,
  warningMissedSince,
  type InactivityRow,
} from "./_shared/challengeInactivity"
import { DROP_MIN_MEMBERS, GROUP_MIN_MEMBERS, activeInJoinOrder, shiftIso } from "./_shared/challengeGroup"
import { handOverIfCreator, memberRowsOf, membersOf } from "./_shared/challengeMembers"

/**
 * The sweep's bound: more active challenges than anyone will ever run. Past
 * it, the oldest-created beyond the first hundred go unswept, which is why it
 * is a bound and not a target.
 */
const MAX_ACTIVE_CHALLENGES = 100

export const getUserEmail = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const id = ctx.db.normalizeId("users", args.userId)
    if (!id) return null
    const user = await ctx.db.get(id)
    return user?.email ?? null
  },
})

/**
 * One email the sweep will send. A member in several challenges who owes
 * the same act gets one `plan` (or `checkin`) email naming them all:
 * `challengeIds`/`challengeNames` list every challenge it covers, and
 * `challengeId`/`challengeName` are the first, which the link opens.
 * `warning` and `closed` are about one challenge; `aboutName` is the quiet
 * member and `missedDays` the run that was counted.
 */
export interface DueReminder {
  to: string
  kind: ReminderKind
  displayName: string
  challengeName: string
  localDate: string
  challengeId: Id<"challenges">
  challengeIds: Id<"challenges">[]
  challengeNames: string[]
  aboutName?: string
  missedDays?: number
  /** For `warning` and `dropped`: the email goes to the quiet member themself. */
  toInactive?: boolean
  /**
   * For `plan` and `checkin`: true when a covered challenge has three or more
   * active members, so the copy says "the group", not "your partner".
   */
  group?: boolean
  /** For `checkin`: the earliest check-in deadline among the covered challenges ("22:00"). */
  checkinDeadline?: string
  /** For `warning`: someone else is in the challenge, so the third quiet day drops the member instead of closing it. */
  dropsMember?: boolean
  /** For `dropped`: exactly one member stays, so the copy says "your partner", not "the others". */
  onePersonLeft?: boolean
}

async function emailOf(ctx: QueryCtx | MutationCtx, userId: string): Promise<string | null> {
  const id = ctx.db.normalizeId("users", userId)
  return id ? ((await ctx.db.get(id))?.email ?? null) : null
}

/** One member's day row in one challenge, or null. */
async function dayRowOf(ctx: MutationCtx, challengeId: Id<"challenges">, userId: string, date: string): Promise<Doc<"challengeDays"> | null> {
  return await ctx.db
    .query("challengeDays")
    .withIndex("by_challenge_user_date", (q) => q.eq("challengeId", challengeId).eq("userId", userId).eq("date", date))
    .unique()
}

/** The member's local date at join: stored on newer rows, derived from `joinedAt` on older ones. */
function joinedDateOf(member: Doc<"challengeMembers">): string {
  return member.joinedDate ?? localDateAndMinutes(member.joinedAt, member.timezone).date
}

export const listActiveChallenges = internalQuery({
  args: {},
  handler: async (ctx) => {
    const challenges = await ctx.db
      .query("challenges")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .take(MAX_ACTIVE_CHALLENGES)
    const out: Array<{ challenge: Doc<"challenges">; members: Doc<"challengeMembers">[] }> = []
    for (const challenge of challenges) {
      out.push({ challenge, members: await membersOf(ctx, challenge._id) })
    }
    return out
  },
})

/**
 * Ends a challenge by hand, which stops its reminders. For test seasons left
 * running on a deployment; nothing in the app calls it. Rows are kept, as
 * `leaveChallenge` keeps them, so the season stays readable (and the creator
 * may reopen it).
 *   npx convex run challengesInternal:endChallenge '{"challengeId":"..."}'
 */
export const endChallenge = internalMutation({
  args: { challengeId: v.id("challenges") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.challengeId, { status: "ended", endedReason: "manual", endedAt: Date.now() })
    return null
  },
})

/** A plan or check-in reminder one row is due, waiting to be grouped by member. */
interface DueRow {
  challenge: Doc<"challenges">
  member: Doc<"challengeMembers">
  row: Doc<"challengeDays"> | null
  localDate: string
  /** The challenge has three or more active members. */
  group: boolean
}

/**
 * The sweep, per active challenge and per active member (all of them, up to
 * eight, in join order):
 *
 * 1. Season over (every member past the end date) ⇒ ended, `seasonOver`.
 * 2. Inactivity first (`_shared/challengeInactivity.ts`): at most four point
 *    reads on `by_challenge_user_date` (the member's last three countable
 *    local dates, none on or before their join day, before the start or up
 *    to the latest reopen, plus today), then warn, clear or drop, each
 *    member on their own warning. Warn and drop wait for the member's plan
 *    deadline and never happen on a day they acted. A drop marks the member
 *    left (`leftAt`, `leftReason: "inactive"`, the creator role handed over
 *    if it was theirs), emails everyone (the dropped one too) and the
 *    challenge runs on. A member alone in it closes it instead, and nothing
 *    more is sent for it in this pass. The warning email goes to the quiet
 *    member, and to the partner in a two-person challenge; a group sees it
 *    in the app.
 * 3. Plan and check-in reminders, judged per row as before, warned members
 *    included.
 *
 * Reminders are then grouped per member: one `plan` email and one `checkin`
 * email at most, naming every challenge it covers, while `remindersSent` is
 * recorded on every row it covers.
 */
export const claimDueReminders = internalMutation({
  args: { nowMs: v.number() },
  handler: async (ctx, args): Promise<DueReminder[]> => {
    const out: DueReminder[] = []
    const dueByMember = new Map<string, { plan: DueRow[]; checkin: DueRow[] }>()
    const challenges = await ctx.db
      .query("challenges")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .take(MAX_ACTIVE_CHALLENGES)

    for (const challenge of challenges) {
      const memberRows = await memberRowsOf(ctx, challenge._id)
      let members = activeInJoinOrder(memberRows)
      let locals = members.map((m) => localDateAndMinutes(args.nowMs, m.timezone))
      const everyonePastEnd = members.length > 0 && locals.every((l) => l.date > challenge.endDate)
      if (everyonePastEnd) {
        await ctx.db.patch(challenge._id, { status: "ended", endedReason: "seasonOver", endedAt: args.nowMs })
        continue
      }

      // ── Inactivity ──
      // A legacy single-slot warning (written before 9 Dec 2026) moves onto the
      // member's own row with two fresh days, or goes if they have left.
      if (challenge.warning) {
        const legacy = challenge.warning
        const i = members.findIndex((m) => m.userId === legacy.userId)
        if (i >= 0 && !members[i]!.warning) {
          const moved = { missedSince: shiftIso(locals[i]!.date, -1), issuedAt: legacy.issuedAt }
          await ctx.db.patch(members[i]!._id, { warning: moved })
          members[i] = { ...members[i]!, warning: moved }
        }
        await ctx.db.patch(challenge._id, { warning: undefined })
      }
      // Judge everyone first (reads only), then act: whether a quiet member is
      // dropped or the challenge closes depends on whether anyone else stays.
      const judged: Array<{ i: number; decision: "warn" | "close" | "clear"; missed: number; dates: string[] }> = []
      for (let i = 0; i < members.length; i++) {
        const member = members[i]!
        const local = locals[i]!
        const today = local.date
        const from = inactivityFrom(joinedDateOf(member), challenge.reopenedDate)
        const dates = countableDates(from, challenge.startDate, today, CLOSE_AFTER_DAYS).filter((d) => d <= challenge.endDate)
        const rows: InactivityRow[] = []
        for (const date of dates) {
          const row = await dayRowOf(ctx, challenge._id, member.userId, date)
          if (row) rows.push(row)
        }
        const missed = missedRun(rows, dates)
        const decision = inactivityDecision({ missed, warning: member.warning, lastDate: dates[dates.length - 1] })
        if (decision === null) continue
        if (decision !== "clear") {
          // Warn or drop only past the member's plan deadline, and never on a day they acted.
          const todayRow = await dayRowOf(ctx, challenge._id, member.userId, today)
          const actedToday = Boolean(todayRow && (todayRow.planSetAt || todayRow.checkinAt))
          if (!inactivityJudgeable({ localMinutes: local.minutes, planDeadline: challenge.planDeadline, actedToday })) continue
        }
        judged.push({ i, decision, missed, dates })
      }
      const localDates = locals.map((l) => l.date)
      const closing = judged.filter((j) => j.decision === "close")
      // Nobody would be left who is not also due a drop: the challenge closes for everyone,
      // with every row kept active, so each of them can still read and reopen it.
      if (closing.length > 0 && closing.length >= members.length) {
        const first = closing[0]!
        await ctx.db.patch(challenge._id, { status: "ended", endedReason: "inactive", endedAt: args.nowMs })
        await pushAboutEmails(ctx, out, "closed", challenge, members, members[first.i]!, first.missed, localDates, new Set())
        continue
      }
      const remaining = members.length - closing.length
      for (const j of judged) {
        const member = members[j.i]!
        if (j.decision === "clear") {
          await ctx.db.patch(member._id, { warning: undefined })
        } else if (j.decision === "warn") {
          const warning = { missedSince: warningMissedSince(j.dates), issuedAt: args.nowMs }
          await ctx.db.patch(member._id, { warning })
          members[j.i] = { ...member, warning }
          // A group hears about it in the app; only the quiet member (and a lone partner) get the email.
          const onlyInactive = members.length >= GROUP_MIN_MEMBERS
          await pushAboutEmails(ctx, out, "warning", challenge, members, member, j.missed, localDates, new Set(), members.length >= DROP_MIN_MEMBERS, onlyInactive)
        }
      }
      let creator = challenge.createdBy
      const dropped = new Set(closing.map((c) => members[c.i]!.userId))
      for (const j of closing) {
        // The others run on without the quiet member. Their row and days are kept; an invite brings them back.
        const member = members[j.i]!
        // The role passes to someone who stays, and the email goes to those who stay plus the member themself.
        const otherLeavers = new Set([...dropped].filter((u) => u !== member.userId))
        const stillIn = memberRows.filter((r) => !otherLeavers.has(r.userId))
        const next = await handOverIfCreator(ctx, { ...challenge, createdBy: creator }, stillIn, member)
        if (next) creator = next.userId
        await ctx.db.patch(member._id, { leftAt: args.nowMs, leftReason: "inactive", warning: undefined })
        await pushAboutEmails(ctx, out, "dropped", challenge, members, member, j.missed, localDates, otherLeavers, false, false, remaining === 1)
      }
      if (dropped.size > 0) {
        const kept = members.map((m, i) => ({ m, l: locals[i]! })).filter(({ m }) => !dropped.has(m.userId))
        members = kept.map((k) => k.m)
        locals = kept.map((k) => k.l)
      }
      const group = members.length >= GROUP_MIN_MEMBERS

      // ── Plan and check-in reminders, per row (a warned member keeps getting them) ──
      for (let i = 0; i < members.length; i++) {
        const member = members[i]!
        const local = locals[i]!
        const row = await ctx.db
          .query("challengeDays")
          .withIndex("by_challenge_user_date", (q) =>
            q.eq("challengeId", challenge._id).eq("userId", member.userId).eq("date", local.date),
          )
          .unique()
        const decision = reminderDecision({
          nowMs: args.nowMs,
          timezone: member.timezone,
          planDeadline: challenge.planDeadline,
          checkinDeadline: challenge.checkinDeadline,
          startDate: challenge.startDate,
          endDate: challenge.endDate,
          dayRow: row,
        })
        if (!decision) continue
        const bucket = dueByMember.get(member.userId) ?? { plan: [], checkin: [] }
        bucket[decision.kind].push({ challenge, member, row, localDate: decision.localDate, group })
        dueByMember.set(member.userId, bucket)
      }
    }

    // ── One email per member per kind, every covered row recorded ──
    for (const [userId, bucket] of dueByMember) {
      // Members without an email are skipped without writing a row, as before.
      const email = await emailOf(ctx, userId)
      if (!email) continue
      for (const kind of ["plan", "checkin"] as const) {
        const due = bucket[kind]
        if (due.length === 0) continue
        for (const d of due) {
          const sent = d.row?.remindersSent ?? { plan: 0, checkin: 0 }
          const remindersSent = {
            plan: sent.plan + (kind === "plan" ? 1 : 0),
            checkin: sent.checkin + (kind === "checkin" ? 1 : 0),
            lastAt: args.nowMs,
          }
          if (d.row) {
            await ctx.db.patch(d.row._id, { remindersSent })
          } else {
            await ctx.db.insert("challengeDays", {
              challengeId: d.challenge._id,
              userId,
              date: d.localDate,
              summary: emptySummary(),
              summaryUpdatedAt: args.nowMs,
              dontsBroken: [],
              remindersSent,
            })
          }
        }
        const first = due[0]!
        // The earliest deadline among the covered challenges: the one the email must not let pass.
        const deadline = due.map((d) => d.challenge.checkinDeadline).sort()[0]!
        out.push({
          to: email,
          kind,
          displayName: first.member.displayName,
          challengeName: first.challenge.name,
          localDate: first.localDate,
          challengeId: first.challenge._id,
          challengeIds: due.map((d) => d.challenge._id),
          challengeNames: due.map((d) => d.challenge.name),
          ...(due.some((d) => d.group) ? { group: true } : {}),
          ...(kind === "checkin" ? { checkinDeadline: deadline } : {}),
        })
      }
    }
    return out
  },
})

/**
 * The warning, closed or dropped email, one to each active member with an
 * address on file (members already dropped in this pass are skipped), or to
 * the quiet member alone when `onlyInactive`.
 */
async function pushAboutEmails(
  ctx: MutationCtx,
  out: DueReminder[],
  kind: "warning" | "closed" | "dropped",
  challenge: Doc<"challenges">,
  members: Doc<"challengeMembers">[],
  inactive: Doc<"challengeMembers">,
  missedDays: number,
  localDates: string[],
  skip: ReadonlySet<string>,
  dropsMember = false,
  onlyInactive = false,
  /** For `dropped`: exactly one member stays, so the copy speaks to a pair. */
  onePersonLeft = false,
): Promise<void> {
  for (let i = 0; i < members.length; i++) {
    const m = members[i]!
    if (skip.has(m.userId)) continue
    if (onlyInactive && m.userId !== inactive.userId) continue
    const email = await emailOf(ctx, m.userId)
    if (!email) continue
    out.push({
      to: email,
      kind,
      displayName: m.displayName,
      challengeName: challenge.name,
      localDate: localDates[i]!,
      challengeId: challenge._id,
      challengeIds: [challenge._id],
      challengeNames: [challenge.name],
      aboutName: inactive.displayName,
      missedDays,
      toInactive: m.userId === inactive.userId,
      ...(dropsMember ? { dropsMember: true } : {}),
      ...(onePersonLeft ? { onePersonLeft: true } : {}),
    })
  }
}
