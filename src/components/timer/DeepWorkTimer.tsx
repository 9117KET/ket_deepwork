/**
 * components/timer/DeepWorkTimer.tsx
 *
 * The timer's face. All of its state lives in `useDeepWorkTimer`, held once by
 * DayPlanner, so the desktop sidebar copy and the mobile tab copy are two views
 * of one countdown rather than two countdowns.
 *
 * The preset row is the focus-block set (25/45/60/90) rather than an arbitrary
 * ladder of minutes, and the configured block is marked, because that length is
 * what a task's progress row is drawn in. Running something else is allowed -
 * it just fills part of a block instead of one exactly.
 *
 * Which length is *yours* is set from here too, on the line under the presets.
 * It used to live at the bottom of the monthly tracking dashboard, a screen
 * away from the only control it affects. Deciding your block length is
 * something you do while looking at the timer and thinking "45 is too short" -
 * so the decision belongs next to the chips that just proved it, and the chip
 * you are already reaching for is the one that sets it.
 */

import { useState, type FormEvent } from 'react'
import { CheckCircle } from 'lucide-react'
import { FOCUS_BLOCK_PRESETS, suggestedBreakMinutes } from '../../domain/focusBlocks'
import { BlockLengthLine, SoundToggle } from './BlockLengthLine'
import type { DeepWorkTimerController } from './useDeepWorkTimer'

export type { TimerTaskOption } from './useDeepWorkTimer'

interface DeepWorkTimerProps {
  timer: DeepWorkTimerController
  /** The rest that goes with the configured block, shown alongside it. */
  breakMinutes?: number
  /**
   * Adopt a length as the configured block. Omitted in share mode and anywhere
   * else the setting is not the viewer's to change, which hides the control
   * rather than showing a dead one.
   */
  onSetBlockLength?: (minutes: number, breakMinutes: number) => void
  /**
   * Bring the desktop Focus screen back over the day. Passed only while a
   * block is live and Focus was put away, so the control exists exactly when
   * there is somewhere to go back to.
   */
  onReturnToFocus?: () => void
}

export function DeepWorkTimer({ timer, breakMinutes, onSetBlockLength, onReturnToFocus }: DeepWorkTimerProps) {
  const {
    label,
    setLabel,
    durationMinutes,
    customInput,
    status,
    minutes,
    seconds,
    fractionComplete,
    options,
    selectedTask,
    isAttributionLocked,
    blockMinutes,
    selectTask,
    setPreset,
    setCustom,
    start,
    pause,
    resume,
    reset,
    elapsedMinutes,
    hasBankableWork,
    stopAndBank,
  } = timer

  // Armed only while a stop would actually cost something, so an untouched
  // block still resets in one click.
  const [confirmStop, setConfirmStop] = useState(false)

  const isRunning = status === 'running'
  const isIdleOrFinished = status === 'idle' || status === 'finished'
  const presetMinutes = FOCUS_BLOCK_PRESETS.map((preset) => preset.minutes)
  const isCustom = !presetMinutes.includes(durationMinutes)

  // A running or paused block holds its task even when the day on screen does
  // not offer it (paged to another day mid-block), so name it as a locked
  // choice rather than showing no task or hiding the control.
  const heldTaskOffScreen =
    isAttributionLocked && selectedTask != null && !options.some((option) => option.id === selectedTask.id)
      ? selectedTask
      : null

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    start()
  }

  return (
    <section className="rounded-lg border border-share-outlineVariant/25 bg-share-surfaceContainerLow p-3 sm:p-4">
      <header className="mb-3">
        <h3 className="text-sm sm:text-base font-semibold text-share-onBg">Deep work timer</h3>
        <p className="text-xs text-share-onSurfaceVariant">
          One block, one thing. Finishing it fills a box on the task.
        </p>
      </header>

      <form onSubmit={handleSubmit} className="space-y-3">
        {(options.length > 0 || heldTaskOffScreen) && (
          <div className="space-y-1">
            <label className="block text-xs text-share-onSurfaceVariant" htmlFor="deep-work-timer-task">
              Working on
            </label>
            <select
              id="deep-work-timer-task"
              value={selectedTask?.id ?? ''}
              disabled={isAttributionLocked}
              onChange={(event) => selectTask(event.target.value)}
              className={`w-full rounded-md border border-share-outlineVariant/40 bg-share-surfaceContainer px-3 py-2 text-sm text-share-onBg focus:border-share-primary focus:outline-none focus:ring-1 focus:ring-share-primary ${
                isAttributionLocked ? 'opacity-60' : ''
              }`}
              title={
                isAttributionLocked
                  ? 'Locked while a session is under way'
                  : 'Credit this session to a task'
              }
            >
              <option value="">No task - just log the time</option>
              {heldTaskOffScreen && (
                <option value={heldTaskOffScreen.id}>{heldTaskOffScreen.title}</option>
              )}
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.title}
                </option>
              ))}
            </select>
            {selectedTask && (
              <p className="text-xs text-share-onSurfaceVariant/70">
                Finishing this block fills its progress boxes.
              </p>
            )}
          </div>
        )}

        <div className="space-y-1">
          <label className="block text-xs text-share-onSurfaceVariant" htmlFor="deep-work-timer-label">
            Session label
          </label>
          <input
            id="deep-work-timer-label"
            type="text"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            className="w-full rounded-md border border-share-outlineVariant/40 bg-share-surfaceContainer px-3 py-2 text-sm text-share-onBg placeholder:text-share-onSurfaceVariant/50 focus:border-share-primary focus:outline-none focus:ring-1 focus:ring-share-primary"
            placeholder="What are you focusing on?"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {FOCUS_BLOCK_PRESETS.map((preset) => {
            const isSelected = durationMinutes === preset.minutes && !isCustom
            const isConfigured = preset.minutes === blockMinutes
            return (
              <button
                key={preset.minutes}
                type="button"
                disabled={isRunning}
                onClick={() => setPreset(preset.minutes)}
                title={`${preset.name} - ${preset.blurb}${isConfigured ? '\nThis is your block length' : ''}`}
                className={`flex min-h-[36px] items-center gap-1 rounded-full border px-3 py-1 transition-colors ${
                  isSelected
                    ? 'border-share-primary bg-share-primary text-share-onPrimary'
                    : 'border-share-outlineVariant/40 bg-share-surfaceContainer text-share-onSurfaceVariant hover:border-share-primary/60 hover:text-share-primary'
                } ${isRunning ? 'opacity-60' : ''}`}
              >
                {isConfigured && (
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${isSelected ? 'bg-share-onPrimary' : 'bg-share-primary'}`}
                    aria-label="Your block length"
                  />
                )}
                {preset.minutes}m
              </button>
            )
          })}
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={3}
            disabled={isRunning}
            value={customInput}
            onChange={(event) => setCustom(event.target.value)}
            placeholder="?? min"
            aria-label="Custom duration in minutes"
            className={`min-h-[36px] w-16 rounded-full border px-2 py-1 text-center transition-colors focus:outline-none focus:ring-1 focus:ring-share-primary ${
              isCustom
                ? 'border-share-primary bg-share-primary text-share-onPrimary'
                : 'border-share-outlineVariant/40 bg-share-surfaceContainer text-share-onSurfaceVariant placeholder:text-share-onSurfaceVariant/40 focus:border-share-primary focus:text-share-primary'
            } ${isRunning ? 'opacity-60' : ''}`}
          />
        </div>

        <BlockLengthLine
          durationMinutes={durationMinutes}
          blockMinutes={blockMinutes}
          breakMinutes={breakMinutes ?? suggestedBreakMinutes(blockMinutes)}
          disabled={isRunning}
          onSetBlockLength={onSetBlockLength}
          trailing={<SoundToggle className="ml-auto" />}
        />

        {status === 'finished' ? (
          <div className="rounded-md border border-share-primaryContainer/40 bg-share-primary/10 px-3 py-2.5">
            <div className="flex items-center gap-2 text-share-primary">
              <CheckCircle className="h-4 w-4 shrink-0" />
              <span className="text-sm font-medium">Block complete</span>
            </div>
            <p className="mt-0.5 text-xs text-share-primaryContainer">
              {durationMinutes} min - {label}
            </p>
            <p className="mt-1 text-xs text-share-onSurfaceVariant">Block logged. Start another or call it done.</p>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-baseline justify-between">
              <p data-testid="timer-clock" className="font-shareHeadline text-[2.5rem] font-extrabold leading-none tabular-nums tracking-[-0.02em] text-share-onBg">
                {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
              </p>
              <p aria-live="polite" className="text-xs text-share-onSurfaceVariant capitalize">{status}</p>
            </div>
            <div className="h-1.5 w-full rounded-full bg-share-outlineVariant/25">
              <div
                className="h-1.5 rounded-full bg-share-primary transition-[width] duration-300"
                style={{ width: `${fractionComplete * 100}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {isIdleOrFinished ? (
            <button
              type="submit"
              className="min-h-[44px] rounded-md border border-share-primary bg-share-primary px-4 py-1.5 text-sm font-medium text-share-onPrimary hover:bg-share-primaryContainer"
            >
              Start
            </button>
          ) : null}

          {isRunning ? (
            <button
              type="button"
              onClick={pause}
              className="min-h-[44px] rounded-md border border-share-outlineVariant/40 bg-share-surfaceContainer px-4 py-1.5 text-sm text-share-onBg hover:border-share-primary/60 hover:text-share-primary"
            >
              Pause
            </button>
          ) : null}

          {status === 'paused' ? (
            <button
              type="button"
              onClick={resume}
              className="min-h-[44px] rounded-md border border-share-primary/60 bg-share-primary/10 px-4 py-1.5 text-sm text-share-primary hover:bg-share-primary/20"
            >
              Resume
            </button>
          ) : null}

          {!isIdleOrFinished && onReturnToFocus ? (
            <button
              type="button"
              onClick={onReturnToFocus}
              className="hidden min-h-[44px] rounded-md border border-share-outlineStrong bg-share-surfaceContainer px-4 py-1.5 text-sm font-medium text-share-onBg hover:border-share-primary/60 hover:text-share-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-share-primary lg:inline-flex lg:items-center"
            >
              Back to focus
            </button>
          ) : null}

          {!isIdleOrFinished ? (
            <button
              type="button"
              onClick={() => (hasBankableWork ? setConfirmStop(true) : reset())}
              className="min-h-[44px] rounded-md border border-share-outlineVariant/40 bg-share-surfaceContainer px-4 py-1.5 text-sm text-share-onSurfaceVariant hover:border-share-primary/60 hover:text-share-primary"
            >
              Stop
            </button>
          ) : null}
        </div>

        {/*
          Stopping a block that has run for a while used to bin the elapsed
          minutes with no warning and no record — which made "a block is already
          running" a choice between losing your place and losing your work.
          Keeping them is the default because they were really worked.
        */}
        {confirmStop && !isIdleOrFinished ? (
          <div className="mt-3 rounded-md border border-share-tertiary/40 bg-share-tertiary/10 p-3">
            <p className="text-sm text-share-onBg">
              This block has run for{' '}
              <span className="font-semibold text-share-tertiary">{formatBlockMinutes(elapsedMinutes)}</span>.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  stopAndBank()
                  setConfirmStop(false)
                }}
                className="min-h-[44px] rounded-md border border-share-primary/60 bg-share-primary/15 px-3 py-1.5 text-sm font-semibold text-share-primary hover:bg-share-primary/25"
              >
                Keep {formatBlockMinutes(elapsedMinutes)} and stop
              </button>
              <button
                type="button"
                onClick={() => {
                  reset()
                  setConfirmStop(false)
                }}
                className="min-h-[44px] rounded-md border border-share-outlineVariant/40 bg-share-surfaceContainer px-3 py-1.5 text-sm text-share-onSurfaceVariant hover:border-red-500/60 hover:text-red-300"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => setConfirmStop(false)}
                className="min-h-[44px] rounded-md px-3 py-1.5 text-sm text-share-onSurfaceVariant hover:text-share-onBg"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </form>
    </section>
  )
}

/** "1h 05m" / "45m" for a block length or an elapsed stretch. */
function formatBlockMinutes(total: number): string {
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h > 0 && m > 0) return `${h}h ${m}m`
  if (h > 0) return `${h}h`
  return `${m}m`
}
