import { describe, expect, it } from 'vitest'
import { exportFileName, journalToMarkdown, type ExportableEntry } from './journalExport'

const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime()

const slipped: ExportableEntry = {
  date: '2026-12-05',
  recordedAt: at(2026, 12, 5, 14, 32),
  mode: 'slipped',
  source: 'voice',
  status: 'ready',
  text: 'I skipped the run.\nNext time: shoes by the door.',
}
const typedEarlier: ExportableEntry = {
  date: '2026-12-04',
  recordedAt: at(2026, 12, 4, 21, 5),
  mode: 'goodThings',
  source: 'typed',
  status: 'ready',
  text: 'Finished the draft.',
}
const pending: ExportableEntry = {
  date: '2026-12-05',
  recordedAt: at(2026, 12, 5, 18, 0),
  mode: 'capture',
  source: 'voice',
  status: 'transcribing',
  text: '',
}

// The fixture, byte for byte: one block per entry, oldest first, a blank line between.
const FIXTURE = `---
date: 2026-12-04
time: 21:05
month: December
day_of_week: Friday
year: 2026
mode: Three good things
source: typed
---

# Journal Entry

## Thoughts and Reflections

Finished the draft.

## Tags

#journal #good-things

---
date: 2026-12-05
time: 14:32
month: December
day_of_week: Saturday
year: 2026
mode: When I slipped
source: voice
---

# Journal Entry

## Thoughts and Reflections

I skipped the run.
Next time: shoes by the door.

## Tags

#journal #slipped

---
date: 2026-12-05
time: 18:00
month: December
day_of_week: Saturday
year: 2026
mode: Quick capture
source: voice
---

# Journal Entry

## Thoughts and Reflections

(not yet transcribed)

## Tags

#journal #capture
`

describe('journalToMarkdown', () => {
  it('matches the vault format byte for byte, oldest first, whatever order the list came in', () => {
    expect(journalToMarkdown([pending, slipped, typedEarlier])).toBe(FIXTURE)
  })

  it('writes the status in place of the text for every entry that is not ready', () => {
    for (const status of ['transcribing', 'failed', 'held'] as const) {
      const md = journalToMarkdown([{ ...slipped, status, text: '' }])
      expect(md).toContain('\n(not yet transcribed)\n')
    }
  })

  it('keeps markup in the text as text: the file is plain Markdown, nothing is escaped or run', () => {
    const md = journalToMarkdown([{ ...slipped, text: '<script>alert(1)</script>' }])
    expect(md).toContain('\n<script>alert(1)</script>\n')
  })

  it('is empty for no entries', () => {
    expect(journalToMarkdown([])).toBe('')
  })

  it('names the file for the day of the export', () => {
    expect(exportFileName('2026-12-05')).toBe('deepblock-journal-2026-12-05.md')
  })
})
