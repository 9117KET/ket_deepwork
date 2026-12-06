/**
 * domain/journalExport.ts
 *
 * Every entry as one Markdown file, in the front-matter shape of the owner's
 * Obsidian vault, so an export drops straight into it. One block per entry,
 * oldest first, blocks separated by a blank line. The text is written as it
 * is: the file is a plain download, never rendered here.
 */

import { journalMode } from './journalModes'
import { formatTimeOfDay, isoDayParts } from './journalDays'

export interface ExportableEntry {
  date: string
  recordedAt: number
  mode: string
  source: 'voice' | 'typed'
  status: 'transcribing' | 'ready' | 'failed' | 'held'
  text: string
}

/** What stands in for the text of an entry that has none yet. */
export const NOT_TRANSCRIBED = '(not yet transcribed)'

export function entryToMarkdown(entry: ExportableEntry): string {
  const mode = journalMode(entry.mode)
  const parts = isoDayParts(entry.date)
  const body = entry.status === 'ready' ? entry.text.trim() : NOT_TRANSCRIBED
  return [
    '---',
    `date: ${entry.date}`,
    `time: ${formatTimeOfDay(entry.recordedAt)}`,
    `month: ${parts.month}`,
    `day_of_week: ${parts.weekday}`,
    `year: ${parts.year}`,
    `mode: ${mode.label}`,
    `source: ${entry.source}`,
    '---',
    '',
    '# Journal Entry',
    '',
    '## Thoughts and Reflections',
    '',
    body,
    '',
    '## Tags',
    '',
    `#journal #${mode.tag}`,
  ].join('\n')
}

/** All entries, oldest first, as one Markdown string ending in a newline. */
export function journalToMarkdown(entries: readonly ExportableEntry[]): string {
  if (entries.length === 0) return ''
  const sorted = [...entries].sort((a, b) => a.recordedAt - b.recordedAt)
  return `${sorted.map(entryToMarkdown).join('\n\n')}\n`
}

/** `deepblock-journal-2026-12-05.md`, named for the day it was exported. */
export function exportFileName(todayIso: string): string {
  return `deepblock-journal-${todayIso}.md`
}
