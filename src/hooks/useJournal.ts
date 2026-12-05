/**
 * hooks/useJournal.ts
 *
 * The journal on the client, four hooks:
 *
 * - `useJournalAccess()`: may this account journal, and how much
 *   transcription time is left today. Skipped for guests.
 * - `useJournalEntries(enabled)`: the caller's entries, newest first, paged.
 * - `useOutboxItems(outbox, userId)`: recordings still on this device, for
 *   this user only.
 * - `useJournalUploader(userId, enabled)`: sends what the outbox holds, on
 *   load, on `online`, when the page comes back, and after every Stop.
 *
 * `useJournalAccess` lives in `journalGate.ts`, the only part every screen
 * carries, and is re-exported here. This module loads with the journal (the
 * page, the recorder sheet, the uploader on Today), never in the main bundle.
 */

import { useEffect, useState } from "react"
import { usePaginatedQuery } from "convex/react"
import {
  createVoiceEntry,
  generateUploadUrl,
  journalErrorCode,
  journalErrorEndsPass,
  journalErrorMessage,
  journalRefs,
  serverUserId,
} from "../services/journalService"
import {
  STALE_RECORDING_MS,
  deviceOutbox,
  heldLiveIds,
  postToUploadUrl,
  recoverInterrupted,
  uploadOutbox,
  type Outbox,
  type OutboxItem,
} from "../storage/journalOutbox"
import { sessionUserId } from "../storage/sessionUser"
import { JOURNAL_SAVED_EVENT } from "./journalGate"

export { JOURNAL_SAVED_EVENT, useJournalAccess, type JournalAccessState } from "./journalGate"

export const JOURNAL_PAGE_SIZE = 20

export function useJournalEntries(enabled: boolean) {
  return usePaginatedQuery(journalRefs.list, enabled ? {} : "skip", { initialNumItems: JOURNAL_PAGE_SIZE })
}

const NO_ITEMS: OutboxItem[] = []

/** This user's recordings still on the device, oldest first; live. */
export function useOutboxItems(outbox: Outbox | null, userId: string | null): OutboxItem[] {
  const [items, setItems] = useState<OutboxItem[]>(NO_ITEMS)
  useEffect(() => {
    if (!outbox || !userId) return
    let alive = true
    const load = () => {
      outbox
        .list(userId)
        .then((list) => {
          if (alive) setItems(list)
        })
        .catch(() => {
          // An unreadable outbox shows nothing rather than breaking the page.
        })
    }
    load()
    const unsubscribe = outbox.subscribe(load)
    return () => {
      alive = false
      unsubscribe()
    }
  }, [outbox, userId])
  return outbox && userId ? items : NO_ITEMS
}

// ── The uploader ─────────────────────────────────────────────────────────────

/** One pass at a time across the whole tab; a trigger during a pass runs one more after it. */
let running: Promise<void> | null = null
let again = false
/** Looks again at recordings left `recording` (live elsewhere, or not yet stale). */
let recoveryTimer: ReturnType<typeof setTimeout> | null = null

/** One pass for whoever is signed in now. Returns whether some item is still waiting on recovery. */
async function uploadPass(): Promise<boolean> {
  const outbox = deviceOutbox()
  const userId = sessionUserId()
  if (!outbox || !userId) return false
  // Locks are read after the items, inside recovery (see recoverInterrupted).
  const recovery = await recoverInterrupted(outbox, userId, Date.now(), () => heldLiveIds())
  await uploadOutbox(outbox, userId, {
    currentUserId: sessionUserId,
    serverUserId,
    generateUploadUrl,
    postAudio: (url, blob, contentType) => postToUploadUrl(url, blob, contentType),
    createVoiceEntry,
    errorCode: journalErrorCode,
    errorMessage: journalErrorMessage,
    errorEndsPass: journalErrorEndsPass,
  })
  return recovery.waiting.length > 0
}

/**
 * Starts a pass now (or queues one behind the running pass). Never throws.
 * Every pass, the first and any repeat, is for the account signed in when it
 * starts; the uploader re-checks it before each server call. `userId` is the
 * caller's account: a caller signed in as someone else starts nothing.
 */
export function runJournalUpload(userId: string): Promise<void> {
  if (sessionUserId() !== userId) return Promise.resolve()
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    let waiting = false
    try {
      do {
        again = false
        waiting = await uploadPass()
      } while (again)
    } catch {
      // The outbox keeps everything; the next trigger tries again.
    } finally {
      running = null
    }
    // A recording left `recording` is looked at again once it could be stale,
    // without waiting for an unrelated event.
    if (recoveryTimer !== null) clearTimeout(recoveryTimer)
    recoveryTimer = null
    if (waiting) {
      recoveryTimer = setTimeout(() => {
        recoveryTimer = null
        const current = sessionUserId()
        if (current) void runJournalUpload(current)
      }, STALE_RECORDING_MS + 1000)
    }
  })()
  return running
}

/** Sends what the outbox holds: now, on `online`, when the page comes back, and after every Stop. */
export function useJournalUploader(userId: string | null, enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !userId) return
    const run = () => void runJournalUpload(userId)
    const onVisible = () => {
      if (document.visibilityState === "visible") run()
    }
    run()
    window.addEventListener("online", run)
    window.addEventListener(JOURNAL_SAVED_EVENT, run)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.removeEventListener("online", run)
      window.removeEventListener(JOURNAL_SAVED_EVENT, run)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [userId, enabled])
}
