import { describe, expect, it } from 'vitest'
import { habitsFor, unusedSuggestions, SUGGESTED_HABITS } from './habitDefaults'
import { DEFAULT_HABIT_DEFINITIONS, type DayState } from './types'

const day = (date: string, habitCompletions: Record<string, boolean>): DayState =>
  ({ date, tasks: [], deepWorkSessions: [], habitCompletions }) as unknown as DayState

describe('habitsFor', () => {
  it('a new account starts with no habits', () => {
    expect(habitsFor({ days: {} })).toEqual([])
    expect(habitsFor({ days: { '2026-12-03': day('2026-12-03', {}) } })).toEqual([])
  })

  it('a saved list is always the list, even an empty one', () => {
    const saved = [{ id: 'h1', label: 'Stretch' }]
    expect(habitsFor({ habitDefinitions: saved, days: {} })).toBe(saved)
    expect(habitsFor({ habitDefinitions: [], days: { d: day('d', { 'habit-gym': true }) } })).toEqual([])
  })

  it('someone who ticked the old defaults without ever saving keeps them', () => {
    const days = { '2026-11-01': day('2026-11-01', { 'habit-gym': true }) }
    expect(habitsFor({ days })).toBe(DEFAULT_HABIT_DEFINITIONS)
    // An unticked record is still their history.
    expect(habitsFor({ days: { d: day('d', { 'habit-pray': false }) } })).toBe(DEFAULT_HABIT_DEFINITIONS)
  })

  it('completions on other ids do not bring the defaults back', () => {
    expect(habitsFor({ days: { d: day('d', { 'habit-123-abc': true }) } })).toEqual([])
  })
})

describe('unusedSuggestions', () => {
  it('offers everything on an empty list', () => {
    expect(unusedSuggestions([])).toEqual([...SUGGESTED_HABITS])
  })
  it('leaves out what is already there, whatever the case or spacing', () => {
    const left = unusedSuggestions([{ id: 'a', label: '  exercise ' }, { id: 'b', label: 'Journal' }])
    expect(left).not.toContain('Exercise')
    expect(left).not.toContain('Journal')
    expect(left).toHaveLength(SUGGESTED_HABITS.length - 2)
  })
})
