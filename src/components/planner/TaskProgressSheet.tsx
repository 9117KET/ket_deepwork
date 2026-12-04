/**
 * components/planner/TaskProgressSheet.tsx
 *
 * The actions behind a task's progress row: start the next block, log time by
 * hand, take hand-logged time back.
 *
 * Starting a block is now the chips' own job, so the sheet is mostly the honest
 * escape hatch for work the timer never saw - a block done on paper, a meeting
 * that ran. It still leads with the timer, because minutes earned that way are
 * real and the sheet is the moment that choice gets made.
 *
 * Hand-logging takes a whole stretch at once, in blocks or as the clock times
 * it actually ran between. An hour away from the desk is one thing that
 * happened, not three identical taps, and making the honest record tedious is
 * how you end up with no record at all. What it never does is change what those
 * minutes mean: everything logged here fills faded, and stays out of the
 * earned-hours scoreboard.
 */

import { useEffect, useMemo, useState } from 'react'
import { Clock, Minus, Timer, X } from 'lucide-react'
import type { ManualLogEntry, TaskProgress } from '../../domain/taskProgress'
import {
  blockAmountOptions,
  describeTaskProgress,
  formatMinutes,
  manualIntervalFromClockRange,
  parseClockRangeMinutes,
} from '../../domain/taskProgress'
import type { DeepWorkSession } from '../../domain/types'
import { BlockAmountPicker } from './BlockAmountPicker'
import { SessionAttributionPanel, type AttributionTarget } from './SessionAttributionPanel'
import { TaskProgressBar, TaskProgressBoxes } from './TaskProgressBoxes'
import { useCoarsePointer } from '../../hooks/useCoarsePointer'
import { useFocusBlocks } from './focusBlockContext'

interface TaskProgressSheetProps {
  taskId: string
  taskTitle: string
  /** The day the task belongs to - a logged clock range is placed on it. */
  dayIso: string
  progress: TaskProgress
  /** Log hand-tracked minutes, with the real interval when one is known. */
  onLogManual: (minutes: number, interval?: { startedAt: string; finishedAt: string }) => void
  /** What has been logged by hand against this task, oldest first. */
  manualEntries: ManualLogEntry[]
  /** Take back the last hand-tracked minutes. Earned time is never removable here. */
  onUndoManual: (minutes: number) => void
  /** Everything recorded against this task, for fixing a wrong attribution. */
  attributedSessions?: DeepWorkSession[]
  /** Where those minutes could go instead. */
  attributionTargets?: AttributionTarget[]
  /** Point a recorded block at a different task, or at none. */
  onReattribute?: (sessionId: string, toTaskId: string | undefined) => void
  /** Start the next block on the timer. Omitted where no timer is in reach. */
  onStartBlock?: (minutes: number) => void
  onClose: () => void
}

export function TaskProgressSheet({
  taskId,
  taskTitle,
  dayIso,
  progress,
  manualEntries,
  onLogManual,
  onUndoManual,
  attributedSessions = [],
  attributionTargets = [],
  onReattribute,
  onStartBlock,
  onClose,
}: TaskProgressSheetProps) {
  const { activeBlock } = useFocusBlocks()
  const isCoarse = useCoarsePointer()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  // The next block to fill, and the last hand-logged one that can be taken back.
  const nextSlot = progress.slots.find(
    (slot) => slot.timerMinutes + slot.manualMinutes < slot.capacityMinutes,
  )
  const logMinutes = nextSlot
    ? nextSlot.capacityMinutes - nextSlot.timerMinutes - nextSlot.manualMinutes
    : progress.blockMinutes
  // Undo takes back the last thing logged, whole. Logging is one gesture, so
  // taking it back has to be one gesture too: an entry covering six blocks that
  // came off a block at a time would make the honest record the tedious one.
  const lastManual = manualEntries.at(-1) ?? null
  const isTimerBusy = activeBlock != null

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-share-bg/80 sm:items-center sm:px-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Log time on ${taskTitle}`}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[85dvh] w-full overflow-y-auto rounded-t-2xl border border-share-outlineVariant/40 bg-share-surfaceContainerHigh p-4 pb-safe-nav shadow-2xl sm:max-w-sm sm:rounded-xl sm:pb-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="break-words text-sm font-semibold text-share-onBg touch:text-[15px]">{taskTitle}</h3>
            <p className="mt-0.5 text-xs text-share-onSurfaceVariant">{describeTaskProgress(progress)}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-m-1 flex shrink-0 items-center justify-center rounded p-1 text-share-onSurfaceVariant hover:bg-share-surfaceContainerHighest hover:text-share-onSurface touch:-m-2 touch:h-11 touch:w-11"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 flex justify-center rounded-lg border border-share-outlineVariant/25 bg-share-surfaceContainerLow py-3">
          {/* On a phone, the same bar as the row, so the two read alike. */}
          {isCoarse ? (
            <span className="w-full px-3">
              <TaskProgressBar progress={progress} taskId={taskId} />
            </span>
          ) : (
            <TaskProgressBoxes progress={progress} taskId={taskId} />
          )}
        </div>

        <div className="mt-4 space-y-2">
          {onStartBlock && nextSlot && (
            <button
              type="button"
              disabled={isTimerBusy}
              onClick={() => {
                onStartBlock(logMinutes)
                onClose()
              }}
              className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg border px-3 py-2 text-left ${
                isTimerBusy
                  ? 'cursor-not-allowed border-share-outlineVariant/40 bg-share-surfaceContainer opacity-60'
                  : 'border-share-primary/50 bg-share-primary/10 hover:bg-share-primary/20'
              }`}
            >
              <Timer className={`h-4 w-4 shrink-0 ${isTimerBusy ? 'text-share-onSurfaceVariant' : 'text-share-primary'}`} />
              <span className="min-w-0">
                <span className={`block text-sm font-medium ${isTimerBusy ? 'text-share-onSurface' : 'text-share-primary'}`}>
                  Start a {formatMinutes(logMinutes)} block
                </span>
                <span className={`block text-xs ${isTimerBusy ? 'text-share-onSurfaceVariant/70' : 'text-share-onSurfaceVariant'}`}>
                  {isTimerBusy ? 'A block is already running' : 'Finished blocks fill in solid'}
                </span>
              </span>
            </button>
          )}

          <ManualLogPanel progress={progress} dayIso={dayIso} onLogManual={onLogManual} />

          {onReattribute && (
            <SessionAttributionPanel
              sessions={attributedSessions}
              targets={attributionTargets}
              onReattribute={onReattribute}
            />
          )}

          {lastManual && (
            <button
              type="button"
              onClick={() => onUndoManual(lastManual.minutes)}
              className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-share-onSurfaceVariant hover:bg-share-surfaceContainerHighest"
            >
              <Minus className="h-4 w-4 shrink-0" />
              <span className="min-w-0">
                <span className="block text-sm">
                  Undo {formatMinutes(lastManual.minutes)} logged by hand
                </span>
                <span className="block text-xs text-share-onSurfaceVariant/70">
                  {describeManualEntry(lastManual)}
                </span>
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * When an entry was claimed, or the stretch it says it covers - whichever the
 * record actually knows. Legacy totals know neither, and say so.
 */
function describeManualEntry(entry: ManualLogEntry): string {
  if (entry.startedAt && entry.finishedAt) {
    return `the stretch ${clock(entry.startedAt)} to ${clock(entry.finishedAt)}`
  }
  if (entry.loggedAt) return `logged at ${clock(entry.loggedAt)}`
  return 'logged before entries were kept'
}

/** An ISO instant as the local wall clock, e.g. "18:20". */
function clock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '--:--'
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * Hand-logging, in one gesture rather than one block at a time.
 *
 * Two ways in, because there are two ways people remember unwatched work. In
 * blocks, when it came in sittings ("that was two of the six I set aside"), and
 * as a time range, when it was one continuous stretch whose clock times you
 * know ("out from seven to quarter past nine"). The range is the more precise
 * of the two and the only one that can express a stretch that is not a whole
 * number of blocks.
 *
 * The block choice is over the empty blocks of this task's own row, so it can
 * never claim minutes the timer already earned, and the option that finishes
 * the task carries the real remainder rather than a whole block - on a task
 * with 1h20 left, "all of it" logs 1h20 and does not claim 1h30. Two blocks of
 * headroom past the plan stay available for the case the estimate was simply
 * short; the row draws those amber.
 *
 * Neither way is treated as earned. Both write `manualLoggedMinutes`, which is
 * what the note in the corner is telling you.
 */
function ManualLogPanel({
  progress,
  dayIso,
  onLogManual,
}: {
  progress: TaskProgress
  dayIso: string
  onLogManual: (minutes: number, interval?: { startedAt: string; finishedAt: string }) => void
}) {
  const [mode, setMode] = useState<'blocks' | 'range'>('blocks')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const options = useMemo(() => blockAmountOptions(progress, 2), [progress])
  const [blocks, setBlocks] = useState(1)
  const selected = options.find((option) => option.blocks === blocks) ?? options[0]

  const rangeMinutes = useMemo(() => parseClockRangeMinutes(from, to), [from, to])
  // A range is the one case where the interval worked is actually known, so it
  // is stored rather than thrown away once the minutes are counted.
  const rangeInterval = useMemo(
    () => manualIntervalFromClockRange(dayIso, from, to),
    [dayIso, from, to],
  )
  const minutes = mode === 'blocks' ? (selected?.minutes ?? null) : rangeMinutes
  const canLog = minutes != null && minutes > 0

  return (
    <div className="rounded-lg border border-share-outlineVariant/40 bg-share-surfaceContainer p-3">
      <div className="flex items-center gap-2">
        <Clock className="h-4 w-4 shrink-0 text-share-onSurfaceVariant" />
        <span className="text-sm text-share-onSurface">Log time by hand</span>
        <span className="ml-auto text-caption text-share-onSurfaceVariant">fills faded</span>
      </div>

      <div className="mt-2 flex gap-1 text-xs">
        {(['blocks', 'range'] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setMode(option)}
            className={`min-h-[32px] rounded-full border px-3 py-1 transition-colors touch:min-h-11 ${
              mode === option
                ? 'border-share-primary/60 bg-share-primary/10 text-share-primary'
                : 'border-share-outlineVariant/40 text-share-onSurfaceVariant hover:text-share-onSurface'
            }`}
          >
            {option === 'blocks' ? 'In blocks' : 'Time range'}
          </button>
        ))}
      </div>

      {mode === 'blocks' ? (
        <BlockAmountPicker
          className="mt-3"
          options={options}
          value={selected?.blocks ?? 1}
          onChange={setBlocks}
          label="How many blocks did you do?"
        />
      ) : (
        <div className="mt-3 flex items-center gap-2">
          <input
            type="time"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            aria-label="Started at"
            className="min-h-[36px] min-w-0 flex-1 rounded-md touch:min-h-11 border border-share-outlineVariant/40 bg-share-surfaceContainerHigh px-2 py-1 text-sm tabular-nums text-share-onBg focus:border-share-primary focus:outline-none"
          />
          <span className="shrink-0 text-xs text-share-onSurfaceVariant">to</span>
          <input
            type="time"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            aria-label="Finished at"
            className="min-h-[36px] min-w-0 flex-1 rounded-md touch:min-h-11 border border-share-outlineVariant/40 bg-share-surfaceContainerHigh px-2 py-1 text-sm tabular-nums text-share-onBg focus:border-share-primary focus:outline-none"
          />
        </div>
      )}

      <button
        type="button"
        disabled={!canLog}
        onClick={() => {
          if (minutes == null || minutes <= 0) return
          onLogManual(minutes, mode === 'range' ? rangeInterval ?? undefined : undefined)
          setFrom('')
          setTo('')
          setBlocks(1)
        }}
        className={`mt-3 flex min-h-[40px] w-full touch:min-h-11 items-center justify-center rounded-md border px-3 py-1.5 text-sm transition-colors ${
          canLog
            ? 'border-share-outlineVariant/60 bg-share-surfaceContainerHigh text-share-onSurface hover:border-share-primary/60 hover:text-share-primary'
            : 'cursor-not-allowed border-share-outlineVariant/30 text-share-onSurfaceVariant/50'
        }`}
      >
        {canLog ? `Log ${formatMinutes(minutes)}` : mode === 'blocks' ? 'Nothing left to log' : 'Set a start and end time'}
      </button>
    </div>
  )
}
