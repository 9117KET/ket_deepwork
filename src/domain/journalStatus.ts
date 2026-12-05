/**
 * domain/journalStatus.ts
 *
 * What an entry's status line says, and whether it offers Try again. A
 * `transcribing` entry older than ten minutes (by `updatedAt`) counts as
 * stuck and may be retried, which is the server's own rule
 * (`STALE_TRANSCRIBING_MS`).
 */

import { STALE_TRANSCRIBING_MS } from './journalRecorder'

export interface StatusLike {
  status: 'transcribing' | 'ready' | 'failed' | 'held'
  heldReason?: 'allowance' | 'tooLarge'
  updatedAt: number
}

export function entryStatusLine(entry: StatusLike, now: number): { text: string; retry: boolean } | null {
  switch (entry.status) {
    case 'ready':
      return null
    case 'transcribing':
      return now - entry.updatedAt > STALE_TRANSCRIBING_MS
        ? { text: 'Still transcribing after 10 minutes.', retry: true }
        : { text: 'Transcribing…', retry: false }
    case 'failed':
      return { text: "Couldn't transcribe", retry: true }
    case 'held':
      return entry.heldReason === 'tooLarge'
        ? { text: 'Too long to transcribe automatically', retry: true }
        : { text: 'Will be transcribed tomorrow', retry: true }
  }
}
