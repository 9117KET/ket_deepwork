/**
 * hooks/journalGate.ts
 *
 * The one piece of the journal every screen carries: may this account
 * journal, and how much transcription time is left today. Everything else
 * (the service, the outbox, the uploader, the list) loads with the journal,
 * so Today's bundle stays the size it was.
 *
 * - A guest calls nothing: the query is never started without a user.
 * - Every other journal call in the app sits behind `allowed` (the button,
 *   the page, the uploader), so an account not on the list calls `access`
 *   and nothing else. The server refuses everyone else anyway; hiding is
 *   courtesy, not the guard.
 * - If `access` itself fails (a client deployed before its backend, a
 *   dropped function), the journal reads as closed instead of breaking the
 *   page it sits on.
 *
 * The query is watched through the Convex client after the service module
 * is loaded, which is what keeps that module out of the main bundle.
 * `useJournal.ts` re-exports this hook, so the journal imports from one place.
 */

import { useEffect, useMemo, useState } from "react"
import { useConvex } from "convex/react"
import { useAuth } from "../contexts/AuthContext"

/** Dispatched on `window` once a recording is safe on the device: the uploader's cue. */
export const JOURNAL_SAVED_EVENT = "deepblock:journal-saved"

/**
 * Dev only: `localStorage.deepblock_dev_journal = "1"` shows the journal's
 * button on Today without a server, so layout tests can measure it as a guest.
 * The whole branch is compiled out of a production build.
 */
const DEV_FORCE_KEY = "deepblock_dev_journal"
function devForced(): boolean {
  if (!import.meta.env.DEV) return false
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(DEV_FORCE_KEY) === "1"
  } catch {
    return false
  }
}

export interface JournalAccessState {
  status: "signedOut" | "loading" | "ready"
  allowed: boolean
  secondsLeftToday: number
  /** The signed-in user's id; the outbox is keyed on it. */
  userId: string | null
  /** True only under the dev override: nothing may be sent to a server. */
  forced: boolean
}

interface AccessReading {
  userId: string
  allowed: boolean
  secondsLeftToday: number
}

export function useJournalAccess(): JournalAccessState {
  const { user } = useAuth()
  const convex = useConvex()
  const forced = devForced()
  const userId = user?.id ?? null
  const [reading, setReading] = useState<AccessReading | null>(null)

  useEffect(() => {
    if (!userId || forced) return
    let alive = true
    let unsubscribe: () => void = () => {}
    void import("../services/journalService")
      .then(({ journalRefs }) => {
        if (!alive) return
        const watch = convex.watchQuery(journalRefs.access, {})
        const read = () => {
          try {
            const value = watch.localQueryResult()
            if (value !== undefined && alive) setReading({ userId, allowed: value.allowed === true, secondsLeftToday: value.secondsLeftToday })
          } catch {
            if (alive) setReading({ userId, allowed: false, secondsLeftToday: 0 })
          }
        }
        unsubscribe = watch.onUpdate(read)
        read()
      })
      .catch(() => {
        if (alive) setReading({ userId, allowed: false, secondsLeftToday: 0 })
      })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [convex, userId, forced])

  return useMemo(() => {
    if (forced) return { status: "ready", allowed: true, secondsLeftToday: 1800, userId: userId ?? "dev-guest", forced: true }
    if (!userId) return { status: "signedOut", allowed: false, secondsLeftToday: 0, userId: null, forced: false }
    // A reading taken for an account that has since signed out is not this account's.
    if (!reading || reading.userId !== userId) return { status: "loading", allowed: false, secondsLeftToday: 0, userId, forced: false }
    return { status: "ready", allowed: reading.allowed, secondsLeftToday: reading.secondsLeftToday, userId, forced: false }
  }, [forced, userId, reading])
}
