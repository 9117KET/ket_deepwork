/**
 * components/habits/MobileHabitsPanel.tsx
 *
 * The phone's Habits tab: who you are trying to be, what you have ticked
 * today, and the last seven days of each.
 *
 * The sidebar's `HabitChecklist` is a card among cards — it collapses, it sits
 * under a heading, it is one of nine things in a column. On a phone Habits is
 * the whole screen, so it gets a screen's worth of shape: the identity
 * statement as a real header rather than a line of small print, and seven dots
 * under every row instead of a bare streak number.
 *
 * The dots are the addition that matters. A streak count tells you the length
 * of a run but not whether you are in one — "0" reads the same for a habit you
 * dropped this morning and one you have never started. `computeHabitWeek` in
 * `domain/habitWeek.ts` separates those, and this row shows the difference:
 * amber for a chain just broken, grey for one that was never there.
 *
 * Each row is one button, so a thumb anywhere on it toggles the habit.
 *
 * See `docs/design/mobile/Habits.dc.html`. The monthly grid was removed in the
 * minimal rewrite; Review shows the same seven days.
 */

import { useState } from 'react'
import type React from 'react'
import { computeHabitWeek } from '../../domain/habitWeek'
import type { DayState, HabitDefinition } from '../../domain/types'

interface MobileHabitsPanelProps {
  habits: HabitDefinition[]
  /** Every day, so each row can look back a week. */
  days: Record<string, DayState | undefined>
  /** The day being shown — the last dot in each row. */
  selectedDay: string
  completions: Record<string, boolean>
  streaks: Record<string, number>
  atRiskHabitIds: Set<string>
  identityStatement: string
  onToggle: (habitId: string, value: boolean) => void
  onSetIdentity: (value: string) => void
  onEditHabits: () => void
}

const DOT_CLASS: Record<string, string> = {
  done: 'bg-share-primary',
  broke: 'bg-share-tertiary',
  missed: 'bg-share-hairline',
}

export function MobileHabitsPanel({
  habits,
  days,
  selectedDay,
  completions,
  streaks,
  atRiskHabitIds,
  identityStatement,
  onToggle,
  onSetIdentity,
  onEditHabits,
}: MobileHabitsPanelProps) {
  const [editingIdentity, setEditingIdentity] = useState(false)
  const [identityDraft, setIdentityDraft] = useState('')

  const doneCount = habits.filter((h) => completions[h.id] === true).length

  const commitIdentity = () => {
    setEditingIdentity(false)
    onSetIdentity(identityDraft.trim())
  }

  const onIdentityKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
  }

  return (
    <div className="mt-3 lg:hidden" data-testid="mobile-habits">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="page-title">Habits</h2>
          <p className="mt-1 text-xs text-share-onSurfaceVariant">
            {doneCount} of {habits.length} today
          </p>
        </div>
        <button
          type="button"
          onClick={onEditHabits}
          aria-label="Edit habit list"
          className="touch-target rounded-lg border border-share-outlineVariant bg-share-surfaceContainer px-3 text-xs text-share-onSurfaceVariant"
        >
          Edit
        </button>
      </div>

      {/* Identity first, because in Atomic Habits the checks are evidence for
          it rather than the other way round. */}
      <div className="mt-4 rounded-2xl border-l-2 border-share-primary bg-share-surfaceContainerLow px-4 py-3">
        <p className="overline">I am</p>
        {editingIdentity ? (
          <input
            autoFocus
            value={identityDraft}
            onChange={(e) => setIdentityDraft(e.target.value)}
            onBlur={commitIdentity}
            onKeyDown={onIdentityKey}
            placeholder="someone who does the hard thing first"
            aria-label="Identity statement"
            className="mt-0.5 min-h-[44px] w-full rounded bg-transparent font-shareHeadline text-base font-bold text-share-onBg outline-none placeholder:font-normal placeholder:text-share-onSurfaceDim"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setIdentityDraft(identityStatement)
              setEditingIdentity(true)
            }}
            className="mt-0.5 min-h-[44px] w-full text-left font-shareHeadline text-base font-bold leading-snug text-share-onBg"
          >
            {identityStatement || (
              <span className="font-normal text-share-onSurfaceDim">someone who… (tap to set)</span>
            )}
          </button>
        )}
      </div>

      <div className="mt-5 flex flex-col gap-2">
        {habits.length === 0 && (
          <button
            type="button"
            onClick={onEditHabits}
            className="min-h-12 w-full rounded-2xl border border-dashed border-share-outlineVariant/50 px-4 text-left text-body text-share-onSurfaceVariant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-share-onBg"
          >
            Add your first habit
          </button>
        )}
        {habits.map((habit) => {
          const isDone = completions[habit.id] === true
          const atRisk = atRiskHabitIds.has(habit.id)
          const week = computeHabitWeek(days, habit.id, selectedDay)
          const streak = streaks[habit.id] ?? 0
          const metaId = `habit-meta-${habit.id}`
          // The whole row is the control: a 24px box inside a tall row was the
          // only thing a thumb could hit before.
          return (
            <button
              key={habit.id}
              type="button"
              onClick={() => onToggle(habit.id, !isDone)}
              aria-label={`${isDone ? 'Uncheck' : 'Check'} ${habit.label}`}
              aria-describedby={metaId}
              aria-pressed={isDone}
              className={`flex min-h-[56px] w-full items-center gap-3 rounded-xl bg-share-surfaceContainerLow px-3.5 py-3 text-left ${
                atRisk ? 'border border-share-tertiary' : ''
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                  isDone
                    ? 'bg-share-primary text-share-onPrimary'
                    : 'border-[1.5px] border-share-outlineVariant'
                }`}
              >
                {isDone && (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                )}
              </span>

              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-1.5">
                  <span className="text-[15px] font-semibold text-share-onBg">{habit.label}</span>
                  {atRisk && (
                    <span className="text-caption font-bold text-share-tertiary">missed yesterday</span>
                  )}
                </span>
                <span className="mt-1.5 flex gap-1" aria-hidden="true">
                  {week.map((d) => (
                    <span key={d.iso} className={`h-2 w-2 rounded-full ${DOT_CLASS[d.state]}`} />
                  ))}
                </span>
              </span>

              <span id={metaId} className="shrink-0 text-xs font-bold tabular-nums text-share-onSurfaceVariant">
                <span className="sr-only">{atRisk ? 'Missed yesterday. ' : ''}Streak </span>
                {streak}
              </span>
            </button>
          )
        })}
      </div>

      <p className="mt-4 text-caption text-share-onSurfaceDim">Last 7 days.</p>
    </div>
  )
}

