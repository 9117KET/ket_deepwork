/**
 * convex/_shared/emailAddress.ts
 *
 * What counts as one email address, for the two places that must agree:
 * sign-up (which stores it) and `send()` (which mails it). Pure.
 *
 * Sign-up used to store whatever string arrived. Two things followed. A
 * comma-separated list was a valid "email", and nodemailer splits such a
 * string into separate recipients, so one account could fan every reminder
 * out to strangers from the owner's Gmail. And "Admin@x.com" was a different
 * account from "admin@x.com" while the admin check folded case, so a variant
 * of the admin's address passed it (security baseline S1, S2; 29 Nov 2026).
 */

export const MAX_EMAIL_LENGTH = 254

// One local part, one "@", a dotted domain; no spaces, separators, quotes or
// angle brackets anywhere, which is what an address list or a display name needs.
const PART = "[^\\s@,;:<>()\\[\\]\"'\\\\]+"
const ONE_ADDRESS = new RegExp(`^${PART}@${PART}\\.${PART}$`)

/** True for exactly one plain address. */
export function isSingleEmailAddress(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_EMAIL_LENGTH && ONE_ADDRESS.test(value)
}

/**
 * Why a sign-up email is refused, or null when it is fine. A new account's
 * address must be one address and already in its canonical form (trimmed,
 * lower case); the client sends it that way, so only a hand-made request is
 * ever told to change its case.
 */
export function signUpEmailProblem(value: unknown): string | null {
  if (!isSingleEmailAddress(value)) return "Enter one valid email address"
  if (value !== value.toLowerCase()) return "Enter your email address in lower case"
  return null
}

/** The address as a new account stores it. */
export function canonicalEmail(value: string): string {
  return value.trim().toLowerCase()
}
