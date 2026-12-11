/**
 * domain/newTask.ts
 *
 * What the add field and its "Time" chip together add. A length typed at the
 * end of the title ("Write report 2h") wins over one chosen on the chip,
 * because it is what the field shows.
 */

import { extractTrailingDuration } from './durations'

export interface AddTaskOptions {
  durationMinutes?: number
}

export function newTaskFrom(text: string, chosenMinutes?: number): { title: string; options?: AddTaskOptions } | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const typed = extractTrailingDuration(trimmed)
  if (typed) return { title: typed.title, options: { durationMinutes: typed.minutes } }
  if (chosenMinutes != null) return { title: trimmed, options: { durationMinutes: chosenMinutes } }
  return { title: trimmed }
}
