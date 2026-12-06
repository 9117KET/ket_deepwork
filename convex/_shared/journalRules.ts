/**
 * convex/_shared/journalRules.ts: the voice journal's numbers and pure rules.
 *
 * No Convex imports, so the client may import it as it imports
 * `challengeReminders`. The server functions in `convex/journal.ts` and
 * `convex/journalInternal.ts` read every limit from here, and the client
 * shows the same ones, so the two sides cannot drift.
 */

export const JOURNAL_MODES = ["capture", "slipped", "work", "goodThings", "weekly"] as const
export type JournalMode = (typeof JOURNAL_MODES)[number]

/** A recording stops itself here. */
export const MAX_ENTRY_SEC = 600
/** Audio transcribed per account per UTC day. */
export const DAILY_ALLOWANCE_SEC = 1800
/** Above this an entry is held (`tooLarge`). Provisional until the iPhone file is measured. */
export const TRANSCRIBE_MAX_BYTES = 8 * 1024 * 1024
/** Above this the upload is refused and deleted. */
export const UPLOAD_CEILING_BYTES = 25 * 1024 * 1024
/** Held entries per account before a new one is refused. */
export const MAX_HELD_ENTRIES = 20
/** Entries of one account that may be `transcribing` at once; past it a new one is held (`allowance`). */
export const MAX_TRANSCRIBING_ENTRIES = 5
/**
 * Bytes per second of audio assumed when a file's size sets the least it may
 * reserve: 16,000 B/s is 128 kbps. Real recordings are smaller than that per
 * second (measured: 2,159,915 B for 599.88 s of Chrome WebM/Opus at 32 kbps,
 * 2,262,709 B for 600 s of AAC, Chromium's MP4 near 89 kbps), so the floor
 * stays at or under a true recording's length and never over-reserves it,
 * while a file that claims 1 s but holds minutes of audio reserves minutes.
 */
export const FLOOR_BYTES_PER_SEC = 16_000
/** Automatic transcription tries per run. */
export const MAX_ATTEMPTS = 3
/** "Try again" runs that may send one entry to the transcriber per UTC day. */
export const MAX_MANUAL_RETRIES_PER_DAY = 3
/** After this a `transcribing` entry may be retried. */
export const STALE_TRANSCRIBING_MS = 10 * 60 * 1000
/** Longest entry text accepted. */
export const MAX_TEXT_CHARS = 50000
/** Longest `clientId`. */
export const MAX_CLIENT_ID = 64

/** Refusals the client may show as is; a retry later may succeed. */
export const JOURNAL_ERROR_CODE = "journal"
/** Refusals no retry of the same upload can ever turn into a success. */
export const JOURNAL_PERMANENT_CODE = "journalPermanent"

/** Saved as the text when the transcriber heard nothing. */
export const EMPTY_TRANSCRIPT_TEXT = "Nothing was heard in this recording."

/** Waits before the second and third automatic tries: 30 s, then 2 min. */
export const RETRY_DELAYS_MS = [30_000, 120_000] as const

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const CLIENT_ID = /^[A-Za-z0-9_-]+$/

/** The UTC calendar day of an instant, as `YYYY-MM-DD`. The allowance is counted per this day. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** A real calendar day written `YYYY-MM-DD` (so `2026-02-30` is refused). */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(ms) && utcDay(ms) === value
}

export function isJournalMode(value: string): value is JournalMode {
  return (JOURNAL_MODES as readonly string[]).includes(value)
}

/** 1 to `MAX_CLIENT_ID` characters of `[A-Za-z0-9_-]`. */
export function isValidClientId(value: string): boolean {
  return value.length >= 1 && value.length <= MAX_CLIENT_ID && CLIENT_ID.test(value)
}

/**
 * The device's claimed length, as whole seconds from 1 to `MAX_ENTRY_SEC`.
 * A claim that is not a finite number reserves the most a recording can
 * last: the claim is never trusted to make the allowance stretch.
 */
export function clampDurationSec(sec: number): number {
  if (!Number.isFinite(sec)) return MAX_ENTRY_SEC
  return Math.min(MAX_ENTRY_SEC, Math.max(1, Math.round(sec)))
}

/**
 * The seconds an entry reserves against the allowance: the clamped claim,
 * but never less than the file's size at `FLOOR_BYTES_PER_SEC` (rounded
 * down), and never more than `MAX_ENTRY_SEC`. So a short claim on a large
 * file cannot pass the daily check again and again before the transcriber
 * reports the real length. A size that is not a finite number reserves the
 * most a recording can last, as a claim that is not one does.
 */
export function reservedSeconds(claimedSec: number, fileBytes: number): number {
  const claimed = clampDurationSec(claimedSec)
  if (!Number.isFinite(fileBytes)) return MAX_ENTRY_SEC
  const floor = Math.floor(Math.max(0, fileBytes) / FLOOR_BYTES_PER_SEC)
  return Math.min(MAX_ENTRY_SEC, Math.max(claimed, floor))
}

/** Whether a `transcribing` entry has waited long enough to be retried by hand. */
export function isStaleTranscription(entry: { status: string; updatedAt: number }, now: number): boolean {
  return entry.status === "transcribing" && now - entry.updatedAt >= STALE_TRANSCRIBING_MS
}

/** The wait before try number `attempts + 1`, given `attempts` tries have failed (1 or 2). */
export function retryDelayMs(attempts: number): number {
  const i = Math.min(Math.max(attempts, 1), RETRY_DELAYS_MS.length) - 1
  return RETRY_DELAYS_MS[i]
}

/** The transcript as it is stored: trimmed, never empty, at most `MAX_TEXT_CHARS`. */
export function transcriptText(raw: string): string {
  const text = raw.trim()
  if (text.length === 0) return EMPTY_TRANSCRIPT_TEXT
  return text.slice(0, MAX_TEXT_CHARS)
}

/**
 * The length the transcriber reported, as whole seconds, or null when it is
 * not a positive finite number (then nothing is corrected).
 */
export function reportedSeconds(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null
  return Math.max(1, Math.round(value))
}

/** Base64 of raw bytes, in chunks so a 10 MB file never builds one giant argument list. */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  let binary = ""
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}
