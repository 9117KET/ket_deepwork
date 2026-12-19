/**
 * convex/reminders.ts — the sweep the cron runs every 15 minutes.
 *
 * Claim first, send second. `claimDueReminders` records every reminder it
 * hands back before this action tries to deliver one, so a send that fails
 * costs one email and a crash mid-loop never doubles any. The rules for who
 * is due live in `_shared/challengeReminders.ts` (plan, check-in) and
 * `_shared/challengeInactivity.ts` (warning, closed, dropped). After them, the
 * personal "plan your day" email for anyone outside a challenge
 * (`reminderSettings.claimPersonalReminders`, `_shared/personalReminders.ts`).
 */

import { internalAction } from "./_generated/server"
import { internal } from "./_generated/api"
import type { DueReminder } from "./challengesInternal"
import { CLOSE_AFTER_DAYS } from "./_shared/challengeInactivity"
import { checkinDeadlinePhrase } from "./_shared/challengeGroup"
import type { DuePersonalReminder } from "./reminderSettings"
import { minutesToHhmm } from "./_shared/personalReminders"

/** The daily "plan your day" email. It always says how to switch it off. */
export function personalReminderEmail(r: DuePersonalReminder, siteUrl: string): { subject: string; text: string } {
  const opening =
    r.usualMinutes === null
      ? `Today's list (${r.localDate}) is still empty.`
      : `You usually have your day planned by ${minutesToHhmm(r.usualMinutes)}, and today's list (${r.localDate}) is still empty.`
  return {
    subject: "Plan your day",
    text: [
      opening,
      ``,
      `Take two minutes: your Top 3 first, then the rest, each with how long it will take.`,
      ``,
      `${siteUrl}/`,
      ``,
      `You get one of these on a morning you haven't planned by your usual time.`,
      `Change the time: ${siteUrl}/?reminders=open (or "Daily reminder" in the account menu).`,
      `Switch them off, no sign-in needed: ${siteUrl}/reminders/off?token=${encodeURIComponent(r.unsubscribeToken)}`,
    ].join("\n"),
  }
}

export function reminderEmail(r: DueReminder, siteUrl: string): { subject: string; text: string } {
  const link = `${siteUrl}/challenge/${r.challengeId}`
  const names = (r.challengeNames.length > 0 ? r.challengeNames : [r.challengeName]).join(", ")
  if (r.kind === "plan") {
    return {
      subject: `Lock in today's plan — ${names}`,
      text: [
        `Hi ${r.displayName},`,
        ``,
        `Your plan for ${r.localDate} is not locked in yet. Put today's Top 3 in the planner, then tap "Lock in today's plan".`,
        ``,
        link,
        ``,
        `These reminders stop the moment you lock in.`,
      ].join("\n"),
    }
  }
  if (r.kind === "checkin") {
    // The challenge's own deadline; "midnight" only for 23:59 (`checkinDeadlinePhrase`).
    const by = checkinDeadlinePhrase(r.checkinDeadline ?? "23:59")
    const who = r.group ? "the group" : "your partner"
    return {
      subject: `Check in before ${by} — ${names}`,
      text: [
        `Hi ${r.displayName},`,
        ``,
        `You have not checked in for ${r.localDate} yet, and the check-in closes at ${by}. Say how it went, own up to any don'ts, and ${who} will see it.`,
        ``,
        link,
      ].join("\n"),
    }
  }
  const about = r.aboutName ?? "Your partner"
  if (r.kind === "warning") {
    // One missed day warns; two more in a row drop the member (or close a challenge they are alone in).
    const quiet = (r.missedDays ?? 1) > 1 ? `for ${r.missedDays} days` : "yesterday"
    const lines = r.toInactive
      ? [
          `Hi ${r.displayName},`,
          ``,
          r.dropsMember
            ? `You did not lock in a plan or check in ${quiet} in "${r.challengeName}". Lock in or check in today or tomorrow and you stay in. After ${CLOSE_AFTER_DAYS} quiet days in a row you drop out, and the others carry on.`
            : `You did not lock in a plan or check in ${quiet} in "${r.challengeName}". Lock in or check in today or tomorrow and it stays open. After ${CLOSE_AFTER_DAYS} quiet days in a row it closes.`,
        ]
      : [
          `Hi ${r.displayName},`,
          ``,
          r.dropsMember
            ? `${about} did not lock in a plan or check in ${quiet} in "${r.challengeName}". If ${about} stays quiet today and tomorrow, ${about} drops out and you carry on. A nudge from the challenge page may help.`
            : `${about} did not lock in a plan or check in ${quiet} in "${r.challengeName}". If ${about} stays quiet today and tomorrow, the challenge closes.`,
        ]
    return {
      subject: `A missed day in ${r.challengeName}`,
      text: [...lines, ``, link].join("\n"),
    }
  }
  if (r.kind === "dropped") {
    if (r.toInactive) {
      return {
        subject: `You are out of ${r.challengeName} for now`,
        text: [
          `Hi ${r.displayName},`,
          ``,
          `You went ${CLOSE_AFTER_DAYS} days without a lock-in or check-in in "${r.challengeName}", so you have dropped out of it. ${r.onePersonLeft ? "Your partner carries on. Everything you recorded is kept: ask them for an invite link" : "It runs on for the others. Everything you recorded is kept: ask one of them for an invite link"} and you are back in with your days, goals and don'ts intact.`,
        ].join("\n"),
      }
    }
    return {
      subject: `${about} has dropped out of ${r.challengeName}`,
      text: [
        `Hi ${r.displayName},`,
        ``,
        `${about} went ${CLOSE_AFTER_DAYS} days without a lock-in or check-in, so they have dropped out of "${r.challengeName}". ${r.onePersonLeft ? "You carry on alone, and you can invite someone new from the challenge page." : "The challenge runs on."} Their days are kept, and an invite link brings them back with everything intact.`,
        ``,
        link,
      ].join("\n"),
    }
  }
  return {
    subject: `${r.challengeName} has closed`,
    text: [
      `Hi ${r.displayName},`,
      ``,
      r.toInactive
        ? `"${r.challengeName}" closed after ${CLOSE_AFTER_DAYS} days without a lock-in or check-in. The season stays readable at ${link}, and you can reopen it or start a new one any time.`
        : `"${r.challengeName}" closed after ${CLOSE_AFTER_DAYS} days without a lock-in or check-in from ${about}. The season stays readable at ${link}. You can start a new one any time.`,
    ].join("\n"),
  }
}

export const sweep = internalAction({
  args: {},
  handler: async (ctx): Promise<{ due: number; sent: number }> => {
    const siteUrl = process.env.SITE_URL ?? ""
    let sent = 0
    // Each kind is claimed on its own, so a failure in one never starves the other.
    let due: DueReminder[] = []
    try {
      due = await ctx.runMutation(internal.challengesInternal.claimDueReminders, { nowMs: Date.now() })
    } catch (e) {
      console.error("[reminders] the challenge claim failed", e)
    }
    for (const r of due) {
      try {
        await ctx.runAction(internal.email.sendEmail, { to: r.to, ...reminderEmail(r, siteUrl) })
        sent++
      } catch (e) {
        console.error("[reminders] could not send", r.kind, "email for", r.localDate, e)
      }
    }
    // Then the personal reminders. A challenge member is skipped inside the claim.
    let personal: DuePersonalReminder[] = []
    try {
      personal = await ctx.runMutation(internal.reminderSettings.claimPersonalReminders, { nowMs: Date.now() })
    } catch (e) {
      console.error("[reminders] the personal claim failed", e)
    }
    for (const r of personal) {
      try {
        await ctx.runAction(internal.email.sendEmail, { to: r.to, ...personalReminderEmail(r, siteUrl) })
        sent++
      } catch (e) {
        console.error("[reminders] could not send the personal email for", r.localDate, e)
      }
    }
    return { due: due.length + personal.length, sent }
  },
})
