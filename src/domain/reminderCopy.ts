/**
 * domain/reminderCopy.ts
 *
 * The sentence the "Daily reminder" sheet shows under its switch, from the
 * same send-time rule the cron uses (`convex/_shared/personalReminders.ts`).
 */

import { minutesToHhmm, sendMinutes } from '../../convex/_shared/personalReminders'

/** When the email comes, in one sentence. */
export function reminderWhenLine(enabled: boolean, usualMinutes: number | null, fallbackTime: string): string {
  if (!enabled) return 'Off. No reminder emails.'
  const at = minutesToHhmm(sendMinutes(usualMinutes, fallbackTime))
  if (usualMinutes === null) {
    return `It comes at ${at} on a morning your list is still empty. After 3 planned days it moves to 30 minutes after your usual time.`
  }
  return `You usually plan by ${minutesToHhmm(usualMinutes)}, so it comes at ${at} on a morning your list is still empty.`
}

/**
 * What the Daily reminder sheet's Save sends besides the timezone: only the
 * fields the person edited, so a change made elsewhere (the email's switch-off
 * link) is never written back. With no saved setting yet, the switch is sent as
 * shown. A half-typed or cleared time is never sent.
 */
export function reminderSavePayload(args: {
  hasSaved: boolean
  enabled: boolean
  editedEnabled: boolean | null
  editedTime: string | null
}): { enabled?: boolean; fallbackTime?: string } {
  const out: { enabled?: boolean; fallbackTime?: string } = {}
  if (args.editedEnabled !== null || !args.hasSaved) out.enabled = args.enabled
  if (args.editedTime !== null && /^([01]\d|2[0-3]):[0-5]\d$/.test(args.editedTime)) out.fallbackTime = args.editedTime
  return out
}
