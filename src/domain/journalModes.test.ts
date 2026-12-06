import { describe, expect, it } from 'vitest'
import { DEFAULT_JOURNAL_MODE, JOURNAL_MODES, isJournalMode, journalMode } from './journalModes'

describe('JOURNAL_MODES', () => {
  it('has the five modes of the contract, Quick capture first and the default', () => {
    expect(JOURNAL_MODES.map((m) => m.id)).toEqual(['capture', 'slipped', 'work', 'goodThings', 'weekly'])
    expect(JOURNAL_MODES[0]!.id).toBe('capture')
    expect(DEFAULT_JOURNAL_MODE).toBe('capture')
  })

  it('labels and prompts are verbatim from the feature record', () => {
    expect(JOURNAL_MODES.map((m) => [m.label, m.prompts])).toEqual([
      ['Quick capture', []],
      [
        'When I slipped',
        [
          'In plain facts, what happened?',
          'What was in my control, and what was not?',
          'One thing to do differently: "If …, then I will …"',
          'One thing that went okay.',
        ],
      ],
      ['Work review', ['What did I learn today?', 'What would I do differently?', "What is tomorrow's first step?"]],
      ['Three good things', ['Three things that went well today, and what I did to help each.']],
      ['Weekly review', ['What moved?', 'What stalled?', 'What will I stop or start?']],
    ])
  })

  it('gives every mode a one-line purpose and a tag safe for Markdown', () => {
    for (const m of JOURNAL_MODES) {
      expect(m.when.length).toBeGreaterThan(0)
      expect(m.when).not.toContain('\n')
      expect(m.tag).toMatch(/^[a-z][a-z-]*$/)
    }
  })

  it('looks a mode up, falling back to Quick capture for an unknown id', () => {
    expect(journalMode('weekly').label).toBe('Weekly review')
    expect(journalMode('nope').id).toBe('capture')
    expect(isJournalMode('slipped')).toBe(true)
    expect(isJournalMode('Slipped')).toBe(false)
    expect(isJournalMode(3)).toBe(false)
  })
})
