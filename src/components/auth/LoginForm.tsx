/**
 * components/auth/LoginForm.tsx
 *
 * The one way in: "Continue with Google" first, email and password second,
 * "Forgot password?" as a two-step code flow, and (on the planner only) a
 * quiet "Try without an account". The planner's first screen passes the
 * welcome copy as `title`/`subtitle`; the challenge and journal pages pass
 * their own.
 *
 * Google sign-in leaves the page and returns to the same path, so an invite
 * link (`/challenge/join?invite=…`) completes after it. Reset replies are the
 * same whether or not an account exists (see `convex/passwordReset.ts`).
 */

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { ErrorLine } from '../ui/Notices'

/** The server refuses shorter (Convex Auth's Password default). */
export const MIN_PASSWORD_LENGTH = 8

type Mode = 'signin' | 'signup' | 'reset-request' | 'reset-confirm'

interface LoginFormProps {
  /** Omit it and the guest option is not offered (a challenge needs an account). */
  onContinueAsGuest?: () => void
  title?: string
  subtitle?: string
}

const inputClass =
  'min-h-12 w-full rounded-lg border border-share-outlineVariant/40 bg-share-surfaceContainer px-3 py-2 text-base text-share-onSurface placeholder:text-share-onSurfaceVariant/60 focus:border-share-primary focus:outline-none focus:ring-1 focus:ring-share-primary'
const primaryClass =
  'inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-share-primary px-3 py-2 text-sm font-bold text-share-onPrimary transition-colors hover:bg-share-primaryContainer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-share-primary disabled:opacity-60'
const quietClass =
  'touch-target inline-flex items-center rounded-lg px-2 py-2 text-left text-sm font-medium text-share-onSurfaceVariant hover:text-share-onSurface focus-visible:outline focus-visible:outline-2 focus-visible:outline-share-primary'
const linkClass =
  'touch-target inline-flex items-center rounded-lg px-2 py-2 text-left text-sm font-bold text-share-primary hover:text-share-primaryContainer focus-visible:outline focus-visible:outline-2 focus-visible:outline-share-primary'

function GoogleMark() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 48 48" className="shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

export function LoginForm({
  onContinueAsGuest,
  title = 'Deepblock',
  subtitle = 'Sign in to keep your planner on every device.',
}: LoginFormProps) {
  const { signIn, signUp, signInWithGoogle, requestPasswordReset, confirmPasswordReset } = useAuth()
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [infoMessage, setInfoMessage] = useState<string | null>(null)

  // Back from Google's page restores this one from the back-forward cache with
  // the form still marked busy; make it usable again.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setSubmitting(false)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  const switchMode = (next: Mode) => {
    setMode(next)
    setErrorMessage(null)
    setInfoMessage(null)
    setPassword('')
    setCode('')
  }

  const handleGoogle = async () => {
    setSubmitting(true)
    setErrorMessage(null)
    const error = await signInWithGoogle(`${window.location.pathname}${window.location.search}`)
    // On success the page is already on its way to Google.
    if (error) {
      setErrorMessage(error.message)
      setSubmitting(false)
    }
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setErrorMessage(null)
    setInfoMessage(null)
    const trimmedEmail = email.trim()

    if (!trimmedEmail) {
      setErrorMessage('Enter your email address.')
      return
    }

    if (mode === 'reset-request') {
      setSubmitting(true)
      const error = await requestPasswordReset(trimmedEmail)
      setSubmitting(false)
      if (error) {
        setErrorMessage(error.message)
        return
      }
      setMode('reset-confirm')
      setInfoMessage(`If an account exists for ${trimmedEmail}, a code is on its way. It works for 15 minutes.`)
      return
    }

    if (mode === 'reset-confirm') {
      if (!/^\d{8}$/.test(code.trim())) {
        setErrorMessage('Enter the 8-digit code from the email.')
        return
      }
      // Trimmed, because sign-in trims what it sends.
      const newPassword = password.trim()
      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        setErrorMessage(`Choose a new password of at least ${MIN_PASSWORD_LENGTH} characters.`)
        return
      }
      setSubmitting(true)
      const error = await confirmPasswordReset({ email: trimmedEmail, code, newPassword })
      setSubmitting(false)
      if (error) setErrorMessage(error.message)
      return
    }

    const trimmedPassword = password.trim()
    if (!trimmedPassword) {
      setErrorMessage('Enter your password.')
      return
    }
    if (mode === 'signup' && trimmedPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`)
      return
    }

    setSubmitting(true)
    const action = mode === 'signin' ? signIn : signUp
    const error = await action({ email: trimmedEmail, password: trimmedPassword })
    if (error) setErrorMessage(error.message)
    setSubmitting(false)
  }

  const resetting = mode === 'reset-request' || mode === 'reset-confirm'
  const submitLabel = {
    signin: submitting ? 'Signing in…' : 'Sign in',
    signup: submitting ? 'Creating account…' : 'Create account',
    'reset-request': submitting ? 'Sending code…' : 'Email me a code',
    'reset-confirm': submitting ? 'Saving…' : 'Set new password',
  }[mode]

  return (
    <div className="w-full max-w-md rounded-xl border border-share-outlineVariant/30 bg-share-surfaceContainerLow p-6 shadow-2xl shadow-black/40">
      <div className="mb-6">
        <h1 className="font-shareHeadline text-title text-share-onSurface [text-wrap:balance]">
          {resetting ? 'Set a new password' : title}
        </h1>
        <p className="mt-2 text-body text-share-onSurfaceVariant">
          {resetting
            ? 'We email you a code. Enter it with your new password and you are signed in.'
            : subtitle}
        </p>
      </div>

      {!resetting && (
        <>
          <button
            type="button"
            onClick={() => void handleGoogle()}
            disabled={submitting}
            className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-lg border border-[#747775] bg-white px-3 py-2 text-sm font-semibold text-[#1F1F1F] transition-colors hover:bg-[#F2F2F2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-share-primary disabled:opacity-60"
          >
            <GoogleMark />
            Continue with Google
          </button>
          <div className="my-5 flex items-center gap-3 text-caption text-share-onSurfaceDim" aria-hidden>
            <span className="h-px flex-1 bg-share-hairline" />
            or with email
            <span className="h-px flex-1 bg-share-hairline" />
          </div>
        </>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-1">
          <label htmlFor="email" className="block text-sm font-medium text-share-onSurface">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            spellCheck={false}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
            placeholder="you@example.com"
            disabled={submitting || mode === 'reset-confirm'}
          />
        </div>

        {infoMessage && (
          <p className="text-sm text-share-onSurface" aria-live="polite">
            {infoMessage}
          </p>
        )}
        {mode === 'reset-confirm' && (
          <div className="space-y-1">
            <label htmlFor="reset-code" className="block text-sm font-medium text-share-onSurface">
              Code from the email
            </label>
            <input
              id="reset-code"
              name="one-time-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
              className={`${inputClass} tracking-[0.3em] tabular-nums`}
              placeholder="12345678"
              disabled={submitting}
            />
          </div>
        )}

        {mode !== 'reset-request' && (
          <div className="space-y-1">
            <div className="flex items-end justify-between gap-2">
              <label htmlFor="password" className="block text-sm font-medium text-share-onSurface">
                {mode === 'reset-confirm' ? 'New password' : 'Password'}
              </label>
              {mode === 'signin' && (
                <button type="button" onClick={() => switchMode('reset-request')} className={`${quietClass} -my-2 -mr-2`}>
                  Forgot password?
                </button>
              )}
            </div>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
              placeholder={mode === 'signin' ? undefined : `At least ${MIN_PASSWORD_LENGTH} characters`}
              disabled={submitting}
            />
          </div>
        )}

        {errorMessage && <ErrorLine message={errorMessage} />}

        <button type="submit" disabled={submitting} className={`mt-2 ${primaryClass}`}>
          {submitLabel}
        </button>
      </form>

      {mode === 'signup' && (
        <p className="mt-2 text-caption text-share-onSurfaceVariant">
          By creating an account you agree to our{' '}
          <Link to="/privacy" className="font-medium text-share-primary hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      )}

      <div className="mt-4 flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between">
        {mode === 'signin' && (
          <button type="button" onClick={() => switchMode('signup')} className={`${linkClass} -mx-2`}>
            New here? Create an account
          </button>
        )}
        {mode === 'signup' && (
          <button type="button" onClick={() => switchMode('signin')} className={`${linkClass} -mx-2`}>
            Have an account? Sign in
          </button>
        )}
        {mode === 'reset-confirm' && (
          <button type="button" onClick={() => switchMode('reset-request')} className={`${quietClass} -mx-2`}>
            Send a new code
          </button>
        )}
        {resetting && (
          <button type="button" onClick={() => switchMode('signin')} className={`${quietClass} -mx-2`}>
            Back to sign in
          </button>
        )}
        {!resetting && onContinueAsGuest && (
          <button type="button" onClick={onContinueAsGuest} className={`${quietClass} -mx-2 sm:text-right`}>
            Try without an account
          </button>
        )}
      </div>
    </div>
  )
}
