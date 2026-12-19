/**
 * components/planner/DailyReminderSheet.tsx
 *
 * "Daily reminder": the switch and the fallback time for the morning "plan
 * your day" email. Opened from the account menu, or from the link in the email
 * (`/?reminders=open`). The line under the switch says when the email comes,
 * from the same rules the cron uses (`convex/_shared/personalReminders.ts`).
 */

import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { DEFAULT_FALLBACK_TIME } from '../../../convex/_shared/personalReminders'
import { reminderSavePayload, reminderWhenLine } from '../../domain/reminderCopy'
import { Sheet } from '../ui/Sheet'
import { ErrorLine } from '../ui/Notices'
import { challengeErrorMessage, deviceTimezone } from '../../services/challengeService'

const FIELD =
  'mt-1 min-h-11 w-full rounded-lg border border-share-outlineStrong bg-share-surfaceContainer px-3 py-2 text-base text-share-onSurface focus:border-share-onBg focus:outline-none focus:ring-1 focus:ring-share-onBg disabled:opacity-50 sm:text-sm'

export function DailyReminderSheet({ onClose }: { onClose: () => void }) {
  const settings = useQuery(api.reminderSettings.mySettings, {})
  const update = useMutation(api.reminderSettings.update)

  // Each field keeps its own edit, and Save sends only what was edited, so a
  // change made elsewhere (the email's switch-off link) is not written back.
  const [draftEnabled, setDraftEnabled] = useState<boolean | null>(null)
  const [draftTime, setDraftTime] = useState<string | null>(null)
  const enabled = draftEnabled ?? settings?.enabled ?? true
  const fallbackTime = draftTime ?? settings?.fallbackTime ?? DEFAULT_FALLBACK_TIME
  const usual = settings?.usualMinutes ?? null

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await update({
        timezone: deviceTimezone(),
        ...reminderSavePayload({ hasSaved: Boolean(settings), enabled, editedEnabled: draftEnabled, editedTime: draftTime }),
      })
      onClose()
    } catch (e) {
      setError(challengeErrorMessage(e))
      setSaving(false)
    }
  }

  return (
    <Sheet
      onClose={onClose}
      kicker="Reminders"
      title="Daily reminder"
      description="One email on a morning you haven't planned your day yet."
      action={{ label: 'Save', onClick: save, pending: saving, pendingLabel: 'Saving…', disabled: settings === undefined }}
    >
      {settings === undefined ? (
        <p className="text-sm text-share-onSurfaceVariant" role="status">
          Loading…
        </p>
      ) : (
        <div className="space-y-4">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={() => setDraftEnabled(!enabled)}
            className="touch-target flex w-full items-center justify-between gap-3 rounded-lg px-1 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-share-onBg"
          >
            <span className="text-sm font-semibold text-share-onSurface">Email me to plan my day</span>
            <span
              aria-hidden
              className={`relative inline-flex h-7 w-12 shrink-0 rounded-full transition-colors motion-reduce:transition-none ${enabled ? 'bg-share-primary' : 'bg-share-outlineStrong'}`}
            >
              <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-transform motion-reduce:transition-none ${enabled ? 'translate-x-6' : 'translate-x-1'}`} />
            </span>
          </button>

          <p className="text-sm text-share-onSurfaceVariant" aria-live="polite">
            {reminderWhenLine(enabled, usual, fallbackTime)}
          </p>

          <div>
            <label htmlFor="reminder-fallback" className="block text-caption font-semibold text-share-onSurfaceVariant">
              {usual === null ? 'Reminder time' : 'Reminder time if your usual time is unclear'}
            </label>
            <input
              id="reminder-fallback"
              name="reminder-time"
              type="time"
              value={fallbackTime}
              disabled={!enabled}
              onChange={(e) => e.target.value && setDraftTime(e.target.value)}
              autoComplete="off"
              className={FIELD}
            />
        </div>

        {error && <ErrorLine message={error} />}
        </div>
      )}
    </Sheet>
  )
}
