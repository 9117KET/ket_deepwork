import Google from "@auth/core/providers/google"
import { convexAuth } from "@convex-dev/auth/server"
import { Password } from "@convex-dev/auth/providers/Password"
import { signUpProfile } from "./_shared/signUpProfile"
import { createOrUpdateUser } from "./_shared/authUsers"
import { gateResetRequest, ResetCode } from "./passwordReset"
import type { GenericActionCtx } from "convex/server"
import type { DataModel } from "./_generated/dataModel"

// Password: `profile` holds a new account to one canonical email address (see
// `_shared/signUpProfile.ts`); `reset` mails an 8-digit code (`passwordReset.ts`).
// Email is still not verified at sign-up (baseline S8); a completed reset
// verifies it. A reset request passes `gateResetRequest` first, because the
// library saves a new code (cancelling the last) before any send-time check.
//
// Google: identity scopes only (openid, email, profile), separate from the
// Calendar connection in `calendar.ts`. Env: AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET.
// `emailVerified` is Google's own flag, never assumed. Which user a Google
// login joins is decided in `_shared/authUsers.ts`.
type Authorize = NonNullable<ReturnType<typeof Password>["authorize"]>

/**
 * `Password(...)` keeps its real config, `authorize` included, under an
 * internal `options` key that Convex Auth (0.0.92) merges over the provider
 * when it loads it; a top-level `authorize` would be ignored. So the gate wraps
 * `options.authorize`.
 */
function withResetGate(provider: ReturnType<typeof Password>): ReturnType<typeof Password> {
  const options = (provider as unknown as { options: { authorize: Authorize } }).options
  const authorizePassword = options.authorize
  const authorize: Authorize = async (params, ctx) => {
    if (params.flow !== "reset") return authorizePassword(params, ctx)
    const email = await gateResetRequest(ctx as unknown as GenericActionCtx<DataModel>, params.email)
    if (email === null) return null
    return authorizePassword({ ...params, email }, ctx)
  }
  return { ...provider, options: { ...options, authorize } } as unknown as ReturnType<typeof Password>
}

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    withResetGate(Password({ profile: signUpProfile, reset: ResetCode })),
    Google({
      profile(google) {
        return {
          id: google.sub,
          name: google.name ?? undefined,
          email: typeof google.email === "string" ? google.email.trim().toLowerCase() : undefined,
          image: google.picture ?? undefined,
          emailVerified: google.email_verified === true,
        }
      },
    }),
  ],
  callbacks: {
    // The library's types allow any data model; ours is the generated one.
    createOrUpdateUser: (ctx, args) =>
      createOrUpdateUser(ctx as never, args as unknown as Parameters<typeof createOrUpdateUser>[1]),
  },
})
