/**
 * convex/_shared/journalAccess.ts: who may use the voice journal.
 *
 * `JOURNAL_EMAILS`: comma-separated; each entry is trimmed and lower-cased.
 * Unset or empty means nobody. The account's stored email must equal an
 * entry exactly: it is never trimmed or case-folded here, because sign-up was
 * once open to any string and "Owner@x.com" or " owner@x.com" is a different
 * account from the owner's. The same rule, for the same reason, as
 * `isAdminEmail` in `convex/challenges.ts`.
 */
export function isJournalEmail(email: string | null | undefined, list: string | undefined = process.env.JOURNAL_EMAILS): boolean {
  if (!email) return false
  const allowed = (list ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0)
  return allowed.includes(email)
}
