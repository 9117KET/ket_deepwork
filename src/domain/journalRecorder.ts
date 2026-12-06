/**
 * domain/journalRecorder.ts
 *
 * The voice recorder as a pure state machine: (state, event) → state. No
 * browser API is touched here; `useVoiceRecorder` feeds it events from
 * `getUserMedia`, `MediaRecorder` and a clock, and acts on what it returns.
 *
 *   idle → requesting → recording → saving → saved
 *              ↘ denied     ↘ (cap, track ended, recorder error) → saving
 *   idle → unsupported (no MediaRecorder, or no type it can record)
 *   any  → error (the device could not keep the recording)
 *
 * `saving` sits between the end of a recording and "Saved": the last chunk is
 * still being written to the outbox, and the sheet only says "Saved" once the
 * item is marked complete on the device. That is the whole promise.
 *
 * A recording that ends for any reason but Stop or the 10:00 cap is
 * `cutShort`: everything up to the cut is kept, and the sheet says so.
 *
 * Until spec 01's `convex/_shared/journalRules.ts` is merged the client keeps
 * its own copy of the numbers it needs (contract, "Shared rules").
 */

/** A recording stops itself here (contract `MAX_ENTRY_SEC`). */
export const MAX_ENTRY_SEC = 600
/** From here the timer counts down instead of up. */
export const COUNTDOWN_FROM_SEC = MAX_ENTRY_SEC - 60
/** Audio transcribed per account per UTC day (contract `DAILY_ALLOWANCE_SEC`). */
export const DAILY_ALLOWANCE_SEC = 1800
/** After this a `transcribing` entry may be retried (contract `STALE_TRANSCRIBING_MS`). */
export const STALE_TRANSCRIBING_MS = 10 * 60 * 1000
/** Longest entry text the server accepts (contract `MAX_TEXT_CHARS`). */
export const MAX_TEXT_CHARS = 50000
/** Asked of the encoder; Safari's MP4 may ignore it (feature record, Step 0). */
export const AUDIO_BITS_PER_SECOND = 32000
/** One chunk to the outbox every five seconds: a crash costs at most this. */
export const TIMESLICE_MS = 5000

export type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'saving' | 'saved' | 'denied' | 'unsupported' | 'error'

/**
 * Why a recording ended. `stopped`, `cap` and `closed` are the user's own ends;
 * the rest cut it short. `deviceFull`: a chunk could not be written to the
 * device (quota, private mode), so the recording ended at what was stored.
 */
export type EndReason = 'stopped' | 'cap' | 'trackEnded' | 'recorderError' | 'closed' | 'deviceFull'

export function isCutShortReason(reason: EndReason): boolean {
  return reason === 'trackEnded' || reason === 'recorderError' || reason === 'deviceFull'
}

export interface RecorderState {
  status: RecorderStatus
  /** Whole seconds recorded so far (frozen once the recording ends). */
  elapsedSec: number
  endReason: EndReason | null
  cutShort: boolean
  /** Once saved after the device ran out of room: whole seconds actually kept. */
  keptSec: number | null
  /** In `error` (and `unsupported` with a reason): what went wrong, as a sentence. */
  message: string | null
}

export type RecorderEvent =
  | { type: 'start' }
  | { type: 'unsupported' }
  | { type: 'granted' }
  | { type: 'denied' }
  | { type: 'tick'; elapsedSec: number }
  | { type: 'stop' }
  /** The sheet was closed while recording: stop and save, never discard. */
  | { type: 'close' }
  | { type: 'trackEnded' }
  | { type: 'recorderError' }
  /** A chunk could not be stored on the device: the recording ends at what was stored. */
  | { type: 'deviceFull' }
  /** The item is complete on the device. `deviceFull`: the last write failed; `keptSec`: what is stored. */
  | { type: 'saved'; deviceFull?: boolean; keptSec?: number; cutShort?: boolean }
  | { type: 'failed'; message: string }
  /** The browser cannot keep a recording on the device (no IndexedDB): say so, never record into memory. */
  | { type: 'noStorage' }
  | { type: 'reset' }

export const NO_STORAGE_MESSAGE = 'This browser can’t keep a recording on this device, so recording is off here.'

export const INITIAL_RECORDER_STATE: RecorderState = {
  status: 'idle',
  elapsedSec: 0,
  endReason: null,
  cutShort: false,
  keptSec: null,
  message: null,
}

function end(state: RecorderState, reason: EndReason): RecorderState {
  return {
    ...state,
    status: 'saving',
    endReason: reason,
    cutShort: isCutShortReason(reason),
  }
}

export function recorderReducer(state: RecorderState, event: RecorderEvent): RecorderState {
  switch (event.type) {
    case 'start':
      if (state.status !== 'idle' && state.status !== 'saved' && state.status !== 'denied' && state.status !== 'error') return state
      return { ...INITIAL_RECORDER_STATE, status: 'requesting' }
    case 'unsupported':
      if (state.status !== 'idle' && state.status !== 'requesting') return state
      return { ...INITIAL_RECORDER_STATE, status: 'unsupported' }
    case 'granted':
      if (state.status !== 'requesting') return state
      return { ...INITIAL_RECORDER_STATE, status: 'recording' }
    case 'denied':
      if (state.status !== 'requesting') return state
      return { ...INITIAL_RECORDER_STATE, status: 'denied' }
    case 'tick': {
      if (state.status !== 'recording') return state
      const elapsedSec = Math.max(state.elapsedSec, Math.min(MAX_ENTRY_SEC, Math.floor(event.elapsedSec)))
      if (elapsedSec >= MAX_ENTRY_SEC) return end({ ...state, elapsedSec: MAX_ENTRY_SEC }, 'cap')
      return elapsedSec === state.elapsedSec ? state : { ...state, elapsedSec }
    }
    case 'stop':
      return state.status === 'recording' ? end(state, 'stopped') : state
    case 'close':
      return state.status === 'recording' ? end(state, 'closed') : state
    case 'trackEnded':
      return state.status === 'recording' ? end(state, 'trackEnded') : state
    case 'recorderError':
      return state.status === 'recording' ? end(state, 'recorderError') : state
    case 'deviceFull':
      return state.status === 'recording' ? end(state, 'deviceFull') : state
    case 'saved': {
      if (state.status !== 'saving') return state
      const keptSec = event.keptSec === undefined ? null : Math.max(0, Math.floor(event.keptSec))
      if (event.deviceFull) return { ...state, status: 'saved', endReason: 'deviceFull', cutShort: true, keptSec }
      // The recorder's final chunk never came: what is kept ends before the user's end.
      if (event.cutShort) return { ...state, status: 'saved', cutShort: true, keptSec }
      return { ...state, status: 'saved', keptSec }
    }
    case 'failed':
      return { ...state, status: 'error', message: event.message }
    case 'noStorage':
      if (state.status !== 'idle' && state.status !== 'requesting') return state
      return { ...INITIAL_RECORDER_STATE, status: 'unsupported', message: NO_STORAGE_MESSAGE }
    case 'reset':
      return INITIAL_RECORDER_STATE
  }
}

/** True through the last minute of a recording: the timer shows the time left. */
export function isLastMinute(state: Pick<RecorderState, 'status' | 'elapsedSec'>): boolean {
  return state.status === 'recording' && state.elapsedSec >= COUNTDOWN_FROM_SEC
}

export function secondsRemaining(elapsedSec: number): number {
  return Math.max(0, MAX_ENTRY_SEC - elapsedSec)
}

/** "4:07": minutes and two-digit seconds, for the running timer. */
export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The container to record in. WebM/Opus first: it honours the 32 kbps ask and
 * the transcriber takes it. MP4 only where WebM is not offered (Safari); in
 * Chromium MP4 ignores the bitrate (feature record, "Step 0 results"). Null
 * when the browser offers neither.
 */
export const MIME_PREFERENCE = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'] as const

export function pickMimeType(isTypeSupported: (type: string) => boolean): string | null {
  for (const type of MIME_PREFERENCE) {
    try {
      if (isTypeSupported(type)) return type
    } catch {
      // A browser that throws on the question does not offer the answer.
    }
  }
  return null
}

/** "28 min left today"; whole minutes, rounded down, never below zero. */
export function minutesLeftLine(secondsLeftToday: number): string {
  const minutes = Math.max(0, Math.floor(secondsLeftToday / 60))
  return `${minutes} min left today`
}
