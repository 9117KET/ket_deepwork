/**
 * hooks/recordingSession.ts
 *
 * One recording, from the microphone request to "complete on the device",
 * with no React in it, so every ordering rule below has a unit test
 * (recordingSession.test.ts) over fake devices. `useVoiceRecorder` creates
 * one per Start and turns its events into the sheet's state.
 *
 * The rules, each from a way a recording could be lost or leak:
 *
 * 1. Nothing records without a visible recorder. Until the recorder is live,
 *    `end()` cancels: when the permission prompt is answered after the sheet
 *    closed, every track obtained is stopped, no recorder is started, and no
 *    outbox item is left. A second `start()` while one runs does nothing.
 * 2. The item exists before a single byte is recorded, and a Web Lock named
 *    after it is held from before the item exists until it is complete, so
 *    no other tab recovers it from under a live recording, however long this
 *    tab stalls.
 * 3. Chunks are written through one queue, in order. If a write fails (the
 *    device is full, private mode), the recording ends there: nothing after
 *    the failed chunk is written, so the stored audio is one unbroken prefix,
 *    kept as complete and cut short, and the sheet says how much was kept.
 * 4. Completion waits for the recorder's own `stop` event, which comes after
 *    its final chunk, on every ending; when a browser never sends it, after
 *    `FINAL_CHUNK_WAIT_MS`. Nothing is written after completion.
 * 5. At completion the item is read back: gone, or already completed by
 *    another tab, or holding no audio at all, is said as such, never "Saved".
 */

import {
  AUDIO_BITS_PER_SECOND,
  MAX_ENTRY_SEC,
  TIMESLICE_MS,
  isCutShortReason,
  pickMimeType,
  type EndReason,
  type RecorderEvent,
} from "../domain/journalRecorder"
import { localIsoDay } from "../domain/journalDays"
import type { JournalMode } from "../domain/journalModes"
import { holdLiveLock, markLive, type Outbox } from "../storage/journalOutbox"

/** How long to wait for a recorder's own `stop` (and final chunk) before completing without it. */
export const FINAL_CHUNK_WAIT_MS = 2000

export const NOTHING_RECORDED_MESSAGE = "Nothing was recorded, so nothing was saved. Try again, or write instead."
export const FINISHED_ELSEWHERE_MESSAGE =
  "Another tab finished this recording before it stopped here. What was recorded until then is kept on this device."
export const GONE_MESSAGE = "This recording is no longer on this device. It may have been sent or removed from another tab."
export const NOT_CLOSED_MESSAGE =
  "The recording is on this device but could not be closed. It will be saved the next time the journal opens."
export const NO_DEVICE_ROOM_MESSAGE = "This device ran out of room before anything was stored, so nothing was saved."
export const LOCK_FAILED_MESSAGE = "The recording couldn’t start safely in this browser. Close other Deepblock tabs and try again."

/** The slice of MediaRecorder the session uses. */
export interface RecorderLike {
  readonly state: "inactive" | "recording" | "paused"
  start(timeslice?: number): void
  stop(): void
  ondataavailable: ((e: { data: Blob }) => void) | null
  onstop: (() => void) | null
  onerror: (() => void) | null
}

export interface TrackLike {
  stop(): void
  addEventListener(type: "ended", listener: () => void): void
}

export interface StreamLike {
  getTracks(): TrackLike[]
  getAudioTracks(): TrackLike[]
}

export interface SessionDeps {
  /** Null where the browser cannot keep a recording on the device. */
  outbox: Outbox | null
  userId: string
  mode: JournalMode
  dispatch(event: RecorderEvent): void
  /** Missing where the browser has no microphone API. */
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<StreamLike>
  /** Missing where the browser has no MediaRecorder. */
  createRecorder?: (stream: StreamLike, options: { mimeType: string; audioBitsPerSecond: number }) => RecorderLike
  isTypeSupported(type: string): boolean
  newClientId(): string
  now(): number
  holdLock?: (clientId: string) => Promise<(() => void) | null>
  /** The item now exists on the device. */
  onClientId?(clientId: string): void
  /** The recorder is live on this stream (the hook adds the level meter and the wake lock). */
  onLive?(stream: StreamLike): void
  /** The microphone is released. */
  onReleased?(): void
  /** The item is complete on the device. */
  onSaved?(clientId: string): void
}

type Phase = "idle" | "starting" | "recording" | "ending" | "done"

export interface RecordingSession {
  start(): Promise<void>
  end(reason: EndReason): void
  /** True from Start until the item is complete (or the start was abandoned). */
  readonly busy: boolean
  /** True only while the recorder is live. */
  readonly live: boolean
}

function deniedName(name: string | undefined): boolean {
  return name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError"
}

function eventFor(reason: EndReason): RecorderEvent {
  switch (reason) {
    case "stopped":
      return { type: "stop" }
    case "closed":
      return { type: "close" }
    case "trackEnded":
      return { type: "trackEnded" }
    case "recorderError":
      return { type: "recorderError" }
    case "deviceFull":
      return { type: "deviceFull" }
    case "cap":
      return { type: "tick", elapsedSec: MAX_ENTRY_SEC }
  }
}

export function createRecordingSession(d: SessionDeps): RecordingSession {
  let phase: Phase = "idle"
  let cancelled = false
  let stream: StreamLike | null = null
  let recorder: RecorderLike | null = null
  let id: string | null = null
  let freeLock: (() => void) | null = null
  let endReason: EndReason | null = null
  let startedAt = 0
  let endedAt: number | null = null
  let tick: ReturnType<typeof setInterval> | null = null
  let finalWait: ReturnType<typeof setTimeout> | null = null
  let queue: Promise<void> = Promise.resolve()
  let writeFailed = false
  let storedSec = 0
  let storedChunks = 0
  let finished = false

  const elapsed = () => Math.min(MAX_ENTRY_SEC, ((endedAt ?? d.now()) - startedAt) / 1000)

  const stopTracks = (s: StreamLike | null) => {
    s?.getTracks().forEach((t) => {
      try {
        t.stop()
      } catch {
        // Already stopped.
      }
    })
  }

  const releaseDevices = () => {
    if (tick !== null) clearInterval(tick)
    tick = null
    const had = stream !== null
    stopTracks(stream)
    stream = null
    if (had) d.onReleased?.()
  }

  const freeLive = () => {
    if (id) markLive(id, false)
    freeLock?.()
    freeLock = null
  }

  /** Rule 1: a start overtaken by a close leaves nothing behind. */
  async function abandon(): Promise<void> {
    releaseDevices()
    if (id && d.outbox) await d.outbox.remove(id).catch(() => {})
    freeLive()
    phase = "done"
    d.dispatch({ type: "reset" })
  }

  async function start(): Promise<void> {
    if (phase !== "idle") return
    phase = "starting"
    d.dispatch({ type: "start" })

    if (!d.getUserMedia || !d.createRecorder) {
      phase = "done"
      d.dispatch({ type: "unsupported" })
      return
    }
    const mimeType = pickMimeType((t) => d.isTypeSupported(t))
    if (!mimeType) {
      phase = "done"
      d.dispatch({ type: "unsupported" })
      return
    }
    const outbox = d.outbox
    if (!outbox) {
      phase = "done"
      d.dispatch({ type: "noStorage" })
      return
    }

    try {
      stream = await d.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (e) {
      if (cancelled) {
        phase = "done"
        return
      }
      phase = "done"
      const name = (e as { name?: string }).name
      if (deniedName(name)) d.dispatch({ type: "denied" })
      else if (name === "NotFoundError" || name === "OverconstrainedError") d.dispatch({ type: "failed", message: "No microphone was found on this device." })
      else d.dispatch({ type: "failed", message: "The microphone could not be started. Try again in a moment." })
      return
    }
    if (cancelled) return abandon()

    // Rule 2: the lock first, then the item, then the recorder.
    const clientId = d.newClientId()
    id = clientId
    try {
      freeLock = d.holdLock ? await d.holdLock(clientId) : null
    } catch {
      // Rule 2: the lock is bounded (holdLiveLock); without it, no recording.
      // No item exists yet, so the microphone is all there is to release.
      id = null
      await abandon()
      if (!cancelled) d.dispatch({ type: "failed", message: LOCK_FAILED_MESSAGE })
      return
    }
    if (cancelled) return abandon()
    markLive(clientId, true)
    const recordedAt = d.now()
    try {
      await outbox.start({ clientId, userId: d.userId, mode: d.mode, date: localIsoDay(recordedAt), recordedAt, mimeType })
    } catch {
      releaseDevices()
      freeLive()
      id = null
      phase = "done"
      if (!cancelled) d.dispatch({ type: "failed", message: "This browser couldn’t keep a recording on this device, so it didn’t start." })
      return
    }
    if (cancelled) return abandon()

    let rec: RecorderLike
    try {
      rec = d.createRecorder(stream, { mimeType, audioBitsPerSecond: AUDIO_BITS_PER_SECOND })
    } catch {
      await abandon()
      d.dispatch({ type: "unsupported" })
      return
    }
    recorder = rec

    rec.ondataavailable = (e) => {
      // Rule 3 and 4: nothing after a failed write, nothing after completion.
      if (finished || writeFailed || !e.data || e.data.size === 0) return
      const at = elapsed()
      const chunk = e.data
      queue = queue.then(async () => {
        if (writeFailed) return
        try {
          await outbox.appendChunk(clientId, chunk, at)
          storedSec = at
          storedChunks += 1
        } catch {
          writeFailed = true
          if (phase === "recording") end("deviceFull")
          else endReason = "deviceFull"
        }
      })
    }
    rec.onstop = () => {
      // The browser stopped it on its own (an error, the track ending): end first.
      if (phase === "recording") {
        endReason = "recorderError"
        endedAt = d.now()
        phase = "ending"
        d.dispatch(eventFor("recorderError"))
      }
      finish()
    }
    rec.onerror = () => end("recorderError")
    stream.getAudioTracks().forEach((track) => track.addEventListener("ended", () => end("trackEnded")))

    startedAt = d.now()
    try {
      rec.start(TIMESLICE_MS)
    } catch {
      recorder = null
      await abandon()
      d.dispatch({ type: "failed", message: "The recorder could not start. Try again in a moment." })
      return
    }
    phase = "recording"
    d.onClientId?.(clientId)
    d.dispatch({ type: "granted" })
    tick = setInterval(() => {
      const at = elapsed()
      d.dispatch({ type: "tick", elapsedSec: at })
      if (at >= MAX_ENTRY_SEC) end("cap")
    }, 250)
    d.onLive?.(stream)
  }

  function end(reason: EndReason): void {
    if (phase === "starting") {
      // Rule 1: not live yet, so this is a cancel.
      cancelled = true
      return
    }
    if (phase !== "recording") return
    phase = "ending"
    endReason = reason
    endedAt = d.now()
    d.dispatch(eventFor(reason))
    if (tick !== null) clearInterval(tick)
    tick = null
    const rec = recorder
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop()
      } catch {
        // Its own stop event, or the wait below, completes it.
      }
    }
    // Rule 4: the recorder's stop event completes it; this only bounds the wait,
    // and a completion from here is cut short: the final chunk never came.
    finalWait = setTimeout(() => finish(true), FINAL_CHUNK_WAIT_MS)
  }

  function finish(tailMissing = false): void {
    if (finished || !id) return
    finished = true
    if (finalWait !== null) clearTimeout(finalWait)
    finalWait = null
    const clientId = id
    const elapsedNow = Math.round(elapsed())
    releaseDevices()
    queue = queue.then(() => complete(clientId, elapsedNow, tailMissing))
  }

  async function complete(clientId: string, elapsedNow: number, tailMissing: boolean): Promise<void> {
    const outbox = d.outbox!
    const reason: EndReason = writeFailed ? "deviceFull" : (endReason ?? "recorderError")
    try {
      // Rule 5: read it back before saying anything.
      const item = await outbox.get(clientId).catch(() => undefined)
      if (item === null) {
        d.dispatch({ type: "failed", message: GONE_MESSAGE })
        return
      }
      if (item && item.state !== "recording") {
        d.dispatch({ type: "failed", message: FINISHED_ELSEWHERE_MESSAGE })
        return
      }
      if ((item ? item.chunkCount : storedChunks) === 0) {
        await outbox.remove(clientId).catch(() => {})
        d.dispatch({ type: "failed", message: writeFailed ? NO_DEVICE_ROOM_MESSAGE : NOTHING_RECORDED_MESSAGE })
        return
      }
      const deviceFull = reason === "deviceFull"
      const cutShort = isCutShortReason(reason) || tailMissing
      await outbox.markComplete(clientId, {
        cutShort,
        // Without its tail, the recording is as long as what was stored.
        durationSec: deviceFull || tailMissing ? Math.round(storedSec) : elapsedNow,
      })
      d.dispatch(
        deviceFull
          ? { type: "saved", deviceFull: true, keptSec: storedSec }
          : tailMissing
            ? { type: "saved", cutShort: true }
            : { type: "saved" },
      )
      d.onSaved?.(clientId)
    } catch {
      d.dispatch({ type: "failed", message: NOT_CLOSED_MESSAGE })
    } finally {
      // Every exit: no longer live here, and the lock is free for recovery.
      freeLive()
      phase = "done"
    }
  }

  return {
    start,
    end,
    get busy() {
      return phase === "starting" || phase === "recording" || phase === "ending"
    },
    get live() {
      return phase === "recording"
    },
  }
}

/** The real browser's devices, for `useVoiceRecorder`. */
export function browserRecordingDeps(): Pick<SessionDeps, "getUserMedia" | "createRecorder" | "isTypeSupported" | "holdLock" | "now"> {
  const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined
  const hasRecorder = typeof MediaRecorder !== "undefined"
  return {
    getUserMedia: media?.getUserMedia ? (c) => media.getUserMedia(c) as Promise<StreamLike> : undefined,
    createRecorder: hasRecorder
      ? (s, o) => new MediaRecorder(s as unknown as MediaStream, o) as unknown as RecorderLike
      : undefined,
    isTypeSupported: (t) => (hasRecorder ? MediaRecorder.isTypeSupported(t) : false),
    holdLock: (clientId) => holdLiveLock(clientId),
    now: () => Date.now(),
  }
}
