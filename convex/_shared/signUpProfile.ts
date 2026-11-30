/**
 * convex/_shared/signUpProfile.ts
 *
 * The Password provider's `profile` hook. It runs for every flow, before the
 * account is looked up, and its `email` is the account id. A new account is
 * held to one canonical address (`emailAddress.ts` says why); signing in is
 * passed through untouched, because an account made before the rule is keyed
 * on the exact string it was made with and must keep working.
 */

import { ConvexError, type Value } from "convex/values"
import { signUpEmailProblem } from "./emailAddress"

export const SIGN_UP_EMAIL_CODE = "signUpEmail"

export function signUpProfile(params: Record<string, Value | undefined>): { email: string } {
  if (params.flow === "signUp") {
    const problem = signUpEmailProblem(params.email)
    if (problem) throw new ConvexError({ code: SIGN_UP_EMAIL_CODE, message: problem })
  }
  return { email: typeof params.email === "string" ? params.email : "" }
}
