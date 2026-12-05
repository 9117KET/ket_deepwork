/**
 * hooks/useVoiceRecorder.ts
 *
 * The recorder for one sheet: a `RecordingSession` per Start (every rule
 * about cancelling, ordering, the device running out of room and the live
 * lock is there, with tests), plus what only a page has: the level meter
 * from an AnalyserNode and a screen wake lock.
 *
 * Unmounting (the sheet closed, the route changed) ends the session: a live
 * recording is stopped and saved, never discarded; a start still waiting on
 * the permission prompt is cancelled and leaves nothing behind.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import { INITIAL_RECORDER_STATE, recorderReducer, type RecorderState } from "../domain/journalRecorder"
import type { JournalMode } from "../domain/journalModes"
import type { Outbox } from "../storage/journalOutbox"
import { newClientId } from "../services/journalService"
import { browserRecordingDeps, createRecordingSession, type RecordingSession, type StreamLike } from "./recordingSession"

interface Options {
  /** Null where the browser cannot keep a recording on the device. */
  outbox: Outbox | null
  userId: string
  mode: JournalMode
  /** Called once the item is complete on the device. */
  onSaved?: (clientId: string) => void
}

interface WakeLockLike {
  release(): Promise<void>
}

export interface VoiceRecorder {
  state: RecorderState
  /** 0 to 1, for the level meter. */
  level: number
  /** The outbox id of the current or last recording. */
  clientId: string | null
  start(): Promise<void>
  stop(): void
  /** The sheet is closing: stop and save, or cancel a start not yet live. */
  close(): void
  reset(): void
}

export function useVoiceRecorder({ outbox, userId, mode, onSaved }: Options): VoiceRecorder {
  const [state, dispatch] = useReducer(recorderReducer, INITIAL_RECORDER_STATE)
  const [level, setLevel] = useState(0)
  const [clientId, setClientId] = useState<string | null>(null)

  const sessionRef = useRef<RecordingSession | null>(null)
  const mountedRef = useRef(true)
  const liveRef = useRef(false)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const rafRef = useRef<number | null>(null)
  const wakeRef = useRef<WakeLockLike | null>(null)
  const onSavedRef = useRef(onSaved)
  useEffect(() => {
    onSavedRef.current = onSaved
  })

  const requestWakeLock = useCallback(async () => {
    const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<WakeLockLike> } }
    if (!nav.wakeLock || wakeRef.current || !liveRef.current) return
    try {
      const lock = await nav.wakeLock.request("screen")
      // The recording ended while the lock was being granted: let it go at once.
      if (!liveRef.current || wakeRef.current) {
        void lock.release().catch(() => {})
        return
      }
      wakeRef.current = lock
      ;(lock as unknown as EventTarget).addEventListener?.("release", () => {
        if (wakeRef.current === lock) wakeRef.current = null
      })
    } catch {
      // Not offered, or refused (low battery): recording goes on without it.
    }
  }, [])

  const attachMeter = useCallback((stream: StreamLike) => {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctx) return
      const ctx = new Ctx()
      audioCtxRef.current = ctx
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      ctx.createMediaStreamSource(stream as unknown as MediaStream).connect(analyser)
      const buf = new Uint8Array(analyser.fftSize)
      let last = 0
      const frame = (t: number) => {
        if (!liveRef.current) return
        if (t - last > 80) {
          last = t
          analyser.getByteTimeDomainData(buf)
          let sum = 0
          for (const v of buf) {
            const x = (v - 128) / 128
            sum += x * x
          }
          setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 3))
        }
        rafRef.current = requestAnimationFrame(frame)
      }
      rafRef.current = requestAnimationFrame(frame)
    } catch {
      // No meter is not a reason to stop recording.
    }
  }, [])

  const detach = useCallback(() => {
    liveRef.current = false
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    void audioCtxRef.current?.close().catch(() => {})
    audioCtxRef.current = null
    void wakeRef.current?.release().catch(() => {})
    wakeRef.current = null
    setLevel(0)
  }, [])

  const start = useCallback(async () => {
    // A double tap, or a start after the sheet is gone, does nothing.
    if (!mountedRef.current || sessionRef.current?.busy) return
    const session = createRecordingSession({
      ...browserRecordingDeps(),
      outbox,
      userId,
      mode,
      dispatch,
      newClientId,
      onClientId: setClientId,
      onLive: (stream) => {
        liveRef.current = true
        attachMeter(stream)
        void requestWakeLock()
      },
      onReleased: detach,
      onSaved: (id) => onSavedRef.current?.(id),
    })
    sessionRef.current = session
    await session.start()
  }, [outbox, userId, mode, attachMeter, requestWakeLock, detach])

  // The wake lock is dropped whenever the page is hidden; ask again on return.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && liveRef.current) void requestWakeLock()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [requestWakeLock])

  // Unmounting stops and saves a live recording, and cancels one still starting.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      sessionRef.current?.end("closed")
    }
  }, [])

  const stop = useCallback(() => sessionRef.current?.end("stopped"), [])
  const close = useCallback(() => sessionRef.current?.end("closed"), [])
  const reset = useCallback(() => {
    if (sessionRef.current?.busy) return
    setClientId(null)
    dispatch({ type: "reset" })
  }, [])

  return { state, level, clientId, start, stop, close, reset }
}
