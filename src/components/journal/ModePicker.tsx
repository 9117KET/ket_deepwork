/**
 * components/journal/ModePicker.tsx
 *
 * The five journaling modes as one choice: a radio group of chips with a
 * roving tab stop (Tab enters at the chosen one, arrows move and choose),
 * and the chosen mode's prompts under it. The chosen chip carries a ✓ as
 * well as its colour, so the colour never says it alone.
 */

import { useRef, type KeyboardEvent } from 'react'
import { JOURNAL_MODES, journalMode, type JournalMode } from '../../domain/journalModes'

interface ModePickerProps {
  value: JournalMode
  onChange: (mode: JournalMode) => void
  /** Names the group for screen readers. */
  label?: string
}

export function ModePicker({ value, onChange, label = 'Kind of entry' }: ModePickerProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const index = JOURNAL_MODES.findIndex((m) => m.id === value)

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    e.preventDefault()
    const next = (index + step + JOURNAL_MODES.length) % JOURNAL_MODES.length
    onChange(JOURNAL_MODES[next]!.id)
    refs.current[next]?.focus()
  }

  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className="flex flex-wrap gap-2">
      {JOURNAL_MODES.map((mode, i) => {
        const checked = mode.id === value
        return (
          <button
            key={mode.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(mode.id)}
            className={`touch-target inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-share-onBg ${
              checked
                ? 'border-share-onSurface bg-share-surfaceContainerHighest font-semibold text-share-onBg'
                : 'border-share-outlineVariant text-share-onSurfaceVariant hover:border-share-outlineStrong hover:text-share-onSurface'
            }`}
          >
            {checked && (
              <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6 9 17l-5-5" />
              </svg>
            )}
            {mode.label}
          </button>
        )
      })}
    </div>
  )
}

/** The chosen mode's one-line purpose and its prompts, as a short list. */
export function ModePrompts({ mode }: { mode: JournalMode }) {
  const info = journalMode(mode)
  return (
    <div className="mt-3">
      <p className="text-caption text-share-onSurfaceVariant">{info.when}</p>
      {info.prompts.length > 0 && (
        <ul className="mt-2 space-y-1.5 border-l-2 border-share-outlineVariant pl-3 text-body text-share-onSurface">
          {info.prompts.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
