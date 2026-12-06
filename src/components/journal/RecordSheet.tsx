/**
 * components/journal/RecordSheet.tsx
 *
 * Tap, talk, stop, saved. The sheet opens on Quick capture with Start ready;
 * a mode can be picked first, which puts its prompts above Start and keeps
 * them in view while recording. Recording shows a timer, a level and one
 * Stop. After Stop it says, in one line, that the entry is saved and what
 * happens next.
 *
 * Closing the sheet while recording (Escape, the scrim, a drag, the route
 * changing) stops and saves: there is no discard here. An entry nobody wants
 * is deleted afterwards, from the journal.
 *
 * Props only, no server: the outbox, the minutes left and three callbacks.
 * That is what lets `/dev/recorder` drive it with an in-memory outbox.
 *
 * Nothing on this sheet has `role="status"`: it mounts on Today, where the
 * undo toast owns that role. Announcements go through a polite live region.
 */

import { useEffect, useRef, useState } from 'react'
import { Sheet, sheetPrimaryButton, sheetQuietButton } from '../ui/Sheet'
import { TextButton } from '../ui/TextButton'
import { ErrorLine, WarningLine } from '../ui/Notices'
import { ModePicker, ModePrompts } from './ModePicker'
import { DEFAULT_JOURNAL_MODE, journalMode, type JournalMode } from '../../domain/journalModes'
import { formatClock, isLastMinute, minutesLeftLine, secondsRemaining } from '../../domain/journalRecorder'
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder'
import type { Outbox, OutboxItem } from '../../storage/journalOutbox'
import { JOURNAL_SAVED_EVENT } from '../../hooks/journalGate'

export interface RecordSheetProps {
  /** Null where the browser cannot keep a recording on the device: the sheet says so and offers Write instead. */
  outbox: Outbox | null
  userId: string
  secondsLeftToday: number
  onClose: () => void
  onWriteInstead: () => void
  onOpenJournal: () => void
}

export function RecordSheet({ outbox, userId, secondsLeftToday, onClose, onWriteInstead, onOpenJournal }: RecordSheetProps) {
  const [mode, setMode] = useState<JournalMode>(DEFAULT_JOURNAL_MODE)
  const [savedOnline, setSavedOnline] = useState(true)
  const recorder = useVoiceRecorder({
    outbox,
    userId,
    mode,
    onSaved: () => {
      setSavedOnline(typeof navigator === 'undefined' ? true : navigator.onLine)
      window.dispatchEvent(new Event(JOURNAL_SAVED_EVENT))
    },
  })
  const { state } = recorder
  const item = useOutboxItem(outbox, recorder.clientId)
  const outOfTime = secondsLeftToday <= 0

  // One polite announcement per change that matters, never one per second.
  const [announce, setAnnounce] = useState('')
  const lastMinute = isLastMinute(state)
  const [prevStatus, setPrevStatus] = useState(state.status)
  const [prevLastMinute, setPrevLastMinute] = useState(lastMinute)
  if (prevStatus !== state.status) {
    setPrevStatus(state.status)
    if (state.status === 'recording') setAnnounce('Recording')
    else if (state.status === 'saved') setAnnounce('Saved on this device')
  }
  if (prevLastMinute !== lastMinute) {
    setPrevLastMinute(lastMinute)
    if (lastMinute) setAnnounce('One minute left. The recording stops at 10 minutes.')
  }

  const close = () => {
    // Stop and save first; the item is completed even after the sheet is gone.
    recorder.close()
    onClose()
  }

  const startRef = useRef<HTMLButtonElement>(null)
  const info = journalMode(mode)
  const recording = state.status === 'recording'
  const saving = state.status === 'saving'

  const title =
    state.status === 'recording'
      ? 'Recording'
      : state.status === 'saving'
        ? 'Saving'
        : state.status === 'saved'
          ? 'Saved'
          : state.status === 'denied'
            ? 'Microphone blocked'
            : state.status === 'unsupported'
              ? "Can't record here"
              : state.status === 'error'
                ? "Couldn't record"
                : 'New journal entry'

  const description = state.status === 'idle' || state.status === 'requesting' ? minutesLeftLine(secondsLeftToday) : undefined

  let body: React.ReactNode
  let footer: React.ReactNode

  if (state.status === 'idle' || state.status === 'requesting') {
    body = (
      <div className="mt-3">
        <ModePicker value={mode} onChange={setMode} />
        <ModePrompts mode={mode} />
        {outOfTime && (
          <WarningLine className="mt-3 text-sm">
            Today&rsquo;s transcription time is used up, so recording is off until tomorrow. A recording now would only be transcribed then.
          </WarningLine>
        )}
      </div>
    )
    footer = (
      <div className="mt-4 space-y-2">
        <div className="flex gap-2">
          <button type="button" onClick={close} className={sheetQuietButton}>
            Cancel
          </button>
          <button
            ref={startRef}
            type="button"
            onClick={() => void recorder.start()}
            disabled={outOfTime || state.status === 'requesting'}
            className={sheetPrimaryButton}
          >
            {state.status === 'requesting' ? 'Starting…' : 'Start recording'}
          </button>
        </div>
        <div className="flex justify-center">
          <TextButton tone="quiet" onClick={onWriteInstead}>
            Write instead
          </TextButton>
        </div>
      </div>
    )
  } else if (recording || saving) {
    const remaining = secondsRemaining(state.elapsedSec)
    body = (
      <div className="mt-3">
        <p className="text-caption font-semibold text-share-onSurfaceVariant">{info.label}</p>
        {info.prompts.length > 0 && (
          <ul className="mt-2 space-y-1.5 border-l-2 border-share-outlineVariant pl-3 text-body text-share-onSurface">
            {info.prompts.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <div className="mt-5 flex items-center gap-4">
          <span aria-hidden className={`h-3 w-3 shrink-0 rounded-full ${recording ? 'bg-share-error motion-safe:animate-pulse' : 'bg-share-outlineStrong'}`} />
          <p role="timer" aria-label={lastMinute ? 'Time left' : 'Time recorded'} className="text-numeral tabular-nums text-share-onBg">
            {lastMinute ? formatClock(remaining) : formatClock(state.elapsedSec)}
          </p>
          {lastMinute && <span className="text-sm text-share-tertiary">left</span>}
          <LevelMeter level={recorder.level} />
        </div>
      </div>
    )
    footer = (
      <div className="mt-5">
        <button type="button" onClick={recorder.stop} disabled={saving} className={`${sheetPrimaryButton} w-full`}>
          {saving ? 'Saving…' : 'Stop'}
        </button>
      </div>
    )
  } else if (state.status === 'saved') {
    // True at this moment: on the device, and about to be sent (or waiting for a connection).
    const next = savedOnline ? 'Sending…' : 'It will be sent when you’re back online.'
    const deviceFull = state.endReason === 'deviceFull'
    const line = deviceFull
      ? `This device ran out of room, so the recording stopped. The first ${formatClock(state.keptSec ?? 0)} was kept on this device. ${next}`
      : state.cutShort
        ? `Saved on this device, cut short at ${formatClock(state.elapsedSec)}. ${next}`
        : `Saved on this device. ${next}`
    body = (
      <div className="mt-3 space-y-2">
        <p className="text-body text-share-onSurface">{line}</p>
        {state.cutShort && !deviceFull && <p className="text-caption text-share-onSurfaceVariant">Everything up to the cut is kept.</p>}
        {item?.lastError && <ErrorLine message={item.lastError} />}
      </div>
    )
    footer = (
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onOpenJournal} className={sheetQuietButton}>
          Open journal
        </button>
        <button type="button" onClick={onClose} className={sheetPrimaryButton}>
          Done
        </button>
      </div>
    )
  } else {
    const message =
      state.status === 'denied'
        ? 'Deepblock wasn’t allowed to use the microphone. Allow it in your browser’s settings for this site (on an iPhone, in Settings), then try again.'
        : state.status === 'unsupported'
          ? (state.message ?? 'This browser can’t record audio.')
          : (state.message ?? 'Something went wrong while recording.')
    body = (
      <div className="mt-3">
        <p className="text-body text-share-onSurface">{message}</p>
      </div>
    )
    footer = (
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={close} className={sheetQuietButton}>
          Cancel
        </button>
        <button type="button" onClick={onWriteInstead} className={sheetPrimaryButton}>
          Write instead
        </button>
      </div>
    )
  }

  return (
    <Sheet onClose={close} title={title} description={description} footer={footer} initialFocus={outOfTime ? undefined : startRef} scrollable>
      {body}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </Sheet>
  )
}

/** A row of bars that rise with the voice. Decoration for the eye only. */
function LevelMeter({ level }: { level: number }) {
  const bars = [0.35, 0.6, 1, 0.6, 0.35]
  return (
    <div aria-hidden className="ml-auto flex h-8 items-center gap-1">
      {bars.map((weight, i) => (
        <span
          key={i}
          className="w-1.5 rounded-full bg-share-onSurfaceVariant transition-[height] duration-75 motion-reduce:transition-none"
          style={{ height: `${Math.max(4, Math.round(32 * Math.min(1, level * weight * 1.4)))}px` }}
        />
      ))}
    </div>
  )
}

/** One outbox item, live; null when there is none (or it has been sent). */
function useOutboxItem(outbox: Outbox | null, clientId: string | null): OutboxItem | null {
  const [item, setItem] = useState<OutboxItem | null>(null)
  useEffect(() => {
    if (!clientId || !outbox) return
    let alive = true
    const load = () => {
      outbox
        .get(clientId)
        .then((i) => {
          if (alive) setItem(i)
        })
        .catch(() => {})
    }
    load()
    const off = outbox.subscribe(load)
    return () => {
      alive = false
      off()
    }
  }, [outbox, clientId])
  return clientId && outbox ? item : null
}
