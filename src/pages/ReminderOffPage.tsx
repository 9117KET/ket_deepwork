/**
 * pages/ReminderOffPage.tsx
 *
 * `/reminders/off?token=…`: the "switch off" link in the daily "plan your day"
 * email. Works without signing in; the token is the credential
 * (`reminderSettings.switchOffByToken`). It asks for a tap rather than acting
 * on load, so a mail scanner that opens the link switches nothing off.
 */

import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation } from 'convex/react'
import { api } from '../../convex/_generated/api'
import { AppChrome } from '../components/layout/AppChrome'
import { ErrorLine } from '../components/ui/Notices'

type State = 'ask' | 'working' | 'done' | 'unknown' | 'error'

export function ReminderOffPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const switchOff = useMutation(api.reminderSettings.switchOffByToken)
  const [state, setState] = useState<State>(token ? 'ask' : 'unknown')

  const confirm = async () => {
    setState('working')
    try {
      const result = await switchOff({ token })
      setState(result.ok ? 'done' : 'unknown')
    } catch {
      setState('error')
    }
  }

  return (
    <AppChrome hideSidebar>
      <div className="mx-auto max-w-md px-4 py-16 md:px-8">
        <h1 className="font-shareHeadline text-2xl font-black text-share-onSurface">Daily reminder emails</h1>
        {state === 'done' ? (
          <div role="status" className="mt-3 space-y-3 text-sm text-share-onSurfaceVariant">
            <p>Done. You won&rsquo;t get &ldquo;Plan your day&rdquo; emails any more.</p>
            <p>
              Changed your mind? Switch them back on under &ldquo;Daily reminder&rdquo; in the account menu of the{' '}
              <Link to="/" className="font-semibold text-share-primary hover:underline">
                planner
              </Link>
              .
            </p>
          </div>
        ) : state === 'unknown' ? (
          <p className="mt-3 text-sm text-share-onSurfaceVariant">
            This link isn&rsquo;t valid any more. Sign in and use &ldquo;Daily reminder&rdquo; in the account menu to switch the emails off.{' '}
            <Link to="/" className="font-semibold text-share-primary hover:underline">
              Open Deepblock
            </Link>
          </p>
        ) : (
          <>
            <p className="mt-3 text-sm text-share-onSurfaceVariant">
              Stop the morning &ldquo;Plan your day&rdquo; email? Challenge reminders, if you are in one, are not affected.
            </p>
            <button
              type="button"
              onClick={confirm}
              disabled={state === 'working'}
              className="touch-target mt-5 w-full rounded-lg bg-share-primary px-4 py-2.5 text-sm font-bold text-share-onPrimary hover:bg-share-primaryContainer disabled:opacity-60"
            >
              {state === 'working' ? 'Switching off…' : 'Switch off reminder emails'}
            </button>
            {state === 'error' && <ErrorLine className="mt-3" message="That didn't go through. Check your connection and try again." />}
          </>
        )}
      </div>
    </AppChrome>
  )
}
