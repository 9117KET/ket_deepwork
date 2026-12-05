/**
 * domain/journalModes.ts
 *
 * The five ways to start a journal entry. A mode is only a frame: it shows a
 * few prompts to speak to and labels the entry. Quick capture has none, and
 * is the default, because most entries are a thought caught while walking.
 *
 * Labels and prompts are verbatim from the feature record
 * (`docs/features/2026-12-05-voice-journal.md`, "The five modes"). The tag is
 * what the Markdown export writes after `#journal`.
 */

export type JournalMode = 'capture' | 'slipped' | 'work' | 'goodThings' | 'weekly'

export interface JournalModeInfo {
  id: JournalMode
  label: string
  /** One line: when this mode fits. */
  when: string
  prompts: readonly string[]
  /** The export's second tag, without the `#`. */
  tag: string
}

export const JOURNAL_MODES: readonly JournalModeInfo[] = [
  {
    id: 'capture',
    label: 'Quick capture',
    when: 'A thought or a moment, as it comes.',
    prompts: [],
    tag: 'capture',
  },
  {
    id: 'slipped',
    label: 'When I slipped',
    when: 'After a mistake or a lapse, while it is fresh.',
    prompts: [
      'In plain facts, what happened?',
      'What was in my control, and what was not?',
      'One thing to do differently: "If …, then I will …"',
      'One thing that went okay.',
    ],
    tag: 'slipped',
  },
  {
    id: 'work',
    label: 'Work review',
    when: 'At the end of a working day.',
    prompts: ['What did I learn today?', 'What would I do differently?', "What is tomorrow's first step?"],
    tag: 'work-review',
  },
  {
    id: 'goodThings',
    label: 'Three good things',
    when: 'Before bed, to end on what went right.',
    prompts: ['Three things that went well today, and what I did to help each.'],
    tag: 'good-things',
  },
  {
    id: 'weekly',
    label: 'Weekly review',
    when: 'Once a week, looking back.',
    prompts: ['What moved?', 'What stalled?', 'What will I stop or start?'],
    tag: 'weekly-review',
  },
]

export const DEFAULT_JOURNAL_MODE: JournalMode = 'capture'

export function journalMode(id: string): JournalModeInfo {
  return JOURNAL_MODES.find((m) => m.id === id) ?? JOURNAL_MODES[0]!
}

export function isJournalMode(id: unknown): id is JournalMode {
  return typeof id === 'string' && JOURNAL_MODES.some((m) => m.id === id)
}
