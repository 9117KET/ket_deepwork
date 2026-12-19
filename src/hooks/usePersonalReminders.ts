/**
 * hooks/usePersonalReminders.ts
 *
 * The two quiet calls behind the daily "plan your day" email
 * (`convex/reminderSettings.ts`, docs/features/2026-12-19-personal-reminders.md):
 *
 * - On app open, a signed-in planner calls `touch` with the device timezone.
 *   The first time it makes the setting, switched on; later it only keeps the
 *   timezone fresh. It never switches reminders back on. A failed call is
 *   tried again whenever the app comes back to the foreground.
 * - When today (or tomorrow) goes from no tasks to its first task *while this
 *   page watches*, `markPlanned` records when: that is how the email learns
 *   the usual planning time. A day that already had tasks when the page first
 *   saw it says nothing about when it was planned (it may have been planned on
 *   another device hours ago), so it is never stamped from here.
 *
 * Both are fire-and-forget: a failure costs one sample, never the planner.
 */

import { useEffect, useRef, useState } from "react"
import { useMutation } from "convex/react"
import { api } from "../../convex/_generated/api"
import { addDays, todayIso } from "../domain/dateUtils"
import { deviceTimezone } from "../services/challengeService"

export function usePersonalReminders({ signedIn, date, hasTask }: { signedIn: boolean; date: string; hasTask: boolean }) {
  const touch = useMutation(api.reminderSettings.touch)
  const markPlanned = useMutation(api.reminderSettings.markPlanned)
  const [touched, setTouched] = useState(false)
  /** Whether each date had a task when last looked at; the first look only records. */
  const lastSeen = useRef(new Map<string, boolean>())
  /** First tasks seen before `touch` landed (today and tomorrow), stamped once it does. */
  const pending = useRef(new Set<string>())

  // Signing out forgets everything, so the next account on this page gets its
  // own `touch` and its own first looks (React's "adjust state on a prop
  // change" pattern for the state; the refs are cleared in the effect below).
  const [wasSignedIn, setWasSignedIn] = useState(signedIn)
  if (wasSignedIn !== signedIn) {
    setWasSignedIn(signedIn)
    if (!signedIn) setTouched(false)
  }

  useEffect(() => {
    if (!signedIn || touched) return
    let cancelled = false
    const attempt = () => {
      touch({ timezone: deviceTimezone() }).then(
        () => !cancelled && setTouched(true),
        () => {},
      )
    }
    attempt()
    const onVisible = () => {
      if (document.visibilityState === "visible") attempt()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [signedIn, touched, touch])

  useEffect(() => {
    if (!signedIn) {
      lastSeen.current.clear()
      pending.current.clear()
      return
    }
    const before = lastSeen.current.get(date)
    lastSeen.current.set(date, hasTask)
    if (before !== false || !hasTask) return
    const today = todayIso()
    if (date !== today && date !== addDays(today, 1)) return
    if (touched) markPlanned({ date }).catch(() => {})
    else pending.current.add(date)
  }, [signedIn, date, hasTask, touched, markPlanned])

  useEffect(() => {
    if (!touched || pending.current.size === 0) return
    const dates = [...pending.current]
    pending.current.clear()
    for (const d of dates) markPlanned({ date: d }).catch(() => {})
  }, [touched, markPlanned])
}
