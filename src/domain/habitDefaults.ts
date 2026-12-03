/**
 * domain/habitDefaults.ts
 *
 * Which habit list a user sees when they have never saved one.
 *
 * A new account starts with none: a habit is a promise, and ten promises
 * somebody else wrote are not yours. The editor offers `SUGGESTED_HABITS` to
 * pick from instead.
 *
 * The old behaviour showed `DEFAULT_HABIT_DEFINITIONS` to anyone without a
 * saved list, and people ticked those rows for months without ever opening
 * the editor. Their completions are keyed on the default ids, so for them the
 * old list is still shown: any recorded tick on a default id keeps it. Hiding
 * it would orphan real history behind keys nothing renders.
 */

import { DEFAULT_HABIT_DEFINITIONS, type AppState, type HabitDefinition } from './types'

/** Neutral starting points offered in the editor. Never added unasked. */
export const SUGGESTED_HABITS: readonly string[] = [
  'Exercise',
  'Read 20 minutes',
  'Sleep by 23:00',
  'Plan tomorrow',
  'Walk outside',
  'No phone in the first hour',
  'Journal',
  'Deep work block',
]

const NO_HABITS: HabitDefinition[] = []

export function habitsFor(state: Pick<AppState, 'habitDefinitions' | 'days'>): HabitDefinition[] {
  if (state.habitDefinitions) return state.habitDefinitions
  const defaultIds = new Set(DEFAULT_HABIT_DEFINITIONS.map((h) => h.id))
  for (const day of Object.values(state.days)) {
    const done = day?.habitCompletions
    if (!done) continue
    for (const id of Object.keys(done)) if (defaultIds.has(id)) return DEFAULT_HABIT_DEFINITIONS
  }
  return NO_HABITS
}

/** Suggestions not already on the list (labels compared trimmed, case-folded). */
export function unusedSuggestions(current: readonly HabitDefinition[]): string[] {
  const have = new Set(current.map((h) => h.label.trim().toLowerCase()))
  return SUGGESTED_HABITS.filter((label) => !have.has(label.toLowerCase()))
}
