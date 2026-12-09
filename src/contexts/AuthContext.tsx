import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  type ReactNode,
} from "react"
import { setSessionUserId } from "../storage/sessionUser"
import { useConvexAuth, useQuery } from "convex/react"
import { useAuthActions } from "@convex-dev/auth/react"
import { ConvexError } from "convex/values"
import { api } from "../../convex/_generated/api"

export interface AppUser {
  id: string
  email?: string
}

interface AuthContextValue {
  user: AppUser | null
  loading: boolean
  signUp: (params: { email: string; password: string }) => Promise<Error | null>
  signIn: (params: { email: string; password: string }) => Promise<Error | null>
  signOut: () => Promise<Error | null>
  /** Leaves the page for Google; comes back to `redirectTo` (a path on this site) signed in. */
  signInWithGoogle: (redirectTo: string) => Promise<Error | null>
  /** Mails a reset code. Resolves null whether or not the address has an account. */
  requestPasswordReset: (email: string) => Promise<Error | null>
  /** Sets the new password with the mailed code and signs in. */
  confirmPasswordReset: (params: { email: string; code: string; newPassword: string }) => Promise<Error | null>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

function friendlyAuthError(e: unknown): Error {
  // The server's own sentence for a refused sign-up address ("Enter one valid email address").
  if (e instanceof ConvexError) {
    const data = e.data as { message?: unknown } | undefined
    if (typeof data?.message === "string") {
      return new Error(/[.!?]$/.test(data.message) ? data.message : `${data.message}.`)
    }
  }
  const msg = e instanceof Error ? e.message : String(e)
  if (msg.includes("InvalidAccountId")) return new Error("No account found with that email address.")
  if (msg.includes("InvalidSecret")) return new Error("Incorrect password. Please try again.")
  if (msg.includes("AccountAlreadyExists")) return new Error("An account with this email already exists. Please sign in.")
  if (msg.includes("TooManyFailedAttempts")) return new Error("Too many failed attempts. Please wait a moment and try again.")
  return new Error("Authentication failed. Please check your credentials and try again.")
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const { signIn: convexSignIn, signOut: convexSignOut } = useAuthActions()

  const currentUser = useQuery(
    api.users.currentUser,
    isAuthenticated ? {} : "skip",
  )

  const user: AppUser | null =
    isAuthenticated && currentUser
      ? { id: currentUser.id, email: currentUser.email ?? undefined }
      : null

  // Readable outside React, for work that outlives a render (the journal's uploader).
  const userId = user?.id ?? null
  useLayoutEffect(() => {
    setSessionUserId(userId)
  }, [userId])

  const signIn = useCallback(
    async ({ email, password }: { email: string; password: string }) => {
      try {
        // Accounts are stored trimmed and lower case. One made before that rule
        // is keyed on the exact string typed then, so that is tried second.
        const canonical = email.trim().toLowerCase()
        try {
          await convexSignIn("password", { email: canonical, password, flow: "signIn" })
        } catch (first) {
          // Any failure, not only "no such account": production redacts the
          // library's plain errors to "Server Error", so the reason cannot be read.
          if (canonical === email) throw first
          try {
            await convexSignIn("password", { email, password, flow: "signIn" })
          } catch {
            throw first
          }
        }
        return null
      } catch (e) {
        return friendlyAuthError(e)
      }
    },
    [convexSignIn],
  )

  const signUp = useCallback(
    async ({ email, password }: { email: string; password: string }) => {
      try {
        await convexSignIn("password", { email: email.trim().toLowerCase(), password, flow: "signUp" })
        return null
      } catch (e) {
        return friendlyAuthError(e)
      }
    },
    [convexSignIn],
  )

  const signOut = useCallback(async () => {
    // Before the token goes: nothing in flight may carry on as this account.
    setSessionUserId(null)
    try {
      await convexSignOut()
      return null
    } catch (e) {
      // Still signed in: say so again.
      setSessionUserId(userId)
      return e instanceof Error ? e : new Error(String(e))
    }
  }, [convexSignOut, userId])

  const signInWithGoogle = useCallback(
    async (redirectTo: string) => {
      try {
        // Convex Auth navigates the window to Google itself.
        await convexSignIn("google", { redirectTo })
        return null
      } catch {
        return new Error("Google sign-in could not start. Check your connection and try again.")
      }
    },
    [convexSignIn],
  )

  const requestPasswordReset = useCallback(
    async (email: string) => {
      // The server answers an address with no account exactly like one with an
      // account (`convex/passwordReset.ts`), and tries both spellings itself, so
      // anything thrown here is a real failure or a limit, never "no account".
      try {
        await convexSignIn("password", { email: email.trim(), flow: "reset" })
        return null
      } catch (e) {
        if (e instanceof ConvexError) {
          const data = e.data as { message?: unknown } | undefined
          if (typeof data?.message === "string") return new Error(data.message)
        }
        return new Error("We couldn't send the code. Check your connection and try again.")
      }
    },
    [convexSignIn],
  )

  const confirmPasswordReset = useCallback(
    async ({ email, code, newPassword }: { email: string; code: string; newPassword: string }) => {
      const attempt = (address: string) =>
        convexSignIn("password", { email: address, code: code.trim(), newPassword, flow: "reset-verification" })
      const canonical = email.trim().toLowerCase()
      try {
        try {
          await attempt(canonical)
        } catch (first) {
          if (canonical === email) throw first
          try {
            await attempt(email)
          } catch {
            throw first
          }
        }
        return null
      } catch {
        // Production hides the library's reasons, and a rate-limited check
        // reads the same as a wrong code, so one sentence covers both.
        return new Error("That code is wrong or has expired. Check the email, or ask for a new code.")
      }
    },
    [convexSignIn],
  )

  return (
    <AuthContext.Provider
      value={{ user, loading: isLoading, signIn, signUp, signOut, signInWithGoogle, requestPasswordReset, confirmPasswordReset }}
    >
      {children}
    </AuthContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider")
  }
  return ctx
}
