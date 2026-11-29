import { convexAuth } from "@convex-dev/auth/server"
import { Password } from "@convex-dev/auth/providers/Password"
import { signUpProfile } from "./_shared/signUpProfile"

// `profile` holds a new account to one canonical email address; see
// `_shared/signUpProfile.ts`. Email is still not verified (baseline S8).
export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [Password({ profile: signUpProfile })],
})
