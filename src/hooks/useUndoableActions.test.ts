/**
 * The staleness rule, tested on its own.
 *
 * This is the part of undo that fails silently when it is wrong: restoring a
 * snapshot over work done after the mistake does not error, it just destroys
 * it. Everything else in the hook is React plumbing; this is the invariant.
 */

import { describe, expect, it } from 'vitest'
import type { AppState } from '../domain/types'
import { UNDO_WINDOW_MS, isForeignChange, isUndoStale, restoreDayTasks, type UndoEntry } from './useUndoableActions'

const state = {} as AppState
const entry = (validAtVersion: number): UndoEntry => ({
  label: 'Deleted "Study German"',
  before: state,
  validAtVersion,
})

describe('isUndoStale — an offer only survives while nothing else moves', () => {
  it('is fresh when the state has not changed since the action', () => {
    expect(isUndoStale(entry(5), 5)).toBe(false)
  })

  it('goes stale the instant anything else changes the state', () => {
    // The user deleted a task, then edited another one. Restoring the snapshot
    // now would revert the edit too.
    expect(isUndoStale(entry(5), 6)).toBe(true)
  })

  it('is stale for any drift, not just the next change', () => {
    expect(isUndoStale(entry(5), 9)).toBe(true)
  })

  it('treats a rolled-back counter as stale rather than assuming freshness', () => {
    // Should not happen, but guessing wrong here costs data.
    expect(isUndoStale(entry(5), 4)).toBe(true)
  })

  it('has nothing to undo when there is no offer', () => {
    expect(isUndoStale(null, 0)).toBe(true)
  })
})

describe('the undo window', () => {
  it('is long enough to notice a mistake and short enough not to go stale', () => {
    expect(UNDO_WINDOW_MS).toBeGreaterThanOrEqual(5_000)
    expect(UNDO_WINDOW_MS).toBeLessThanOrEqual(30_000)
  })
})

/** A minimal day for the restore tests. */
function day(date: string, taskIds: string[], sessionIds: string[] = []) {
  return {
    date,
    tasks: taskIds.map((id) => ({ id, title: id, sectionId: 'highPriority', date, isDone: false })),
    deepWorkSessions: sessionIds.map((id) => ({ id, label: 'Deep work block', durationMinutes: 45, startedAt: '2026-12-09T09:00:00.000Z' })),
    habitCompletions: {},
  } as unknown as AppState['days'][string]
}

describe('restoreDayTasks: Undo of a move puts back the order and nothing else (review round 1)', () => {
  const TODAY = '2026-12-09'
  const OTHER = '2026-12-08'
  const before = { days: { [TODAY]: day(TODAY, ['A', 'B']), [OTHER]: day(OTHER, ['x']) } } as unknown as AppState

  it('a session recorded after the move survives Undo', () => {
    // After the move: B before A, and a block lands (timer, away claim or another device).
    const current = {
      days: { [TODAY]: day(TODAY, ['B', 'A'], ['s1']), [OTHER]: day(OTHER, ['x', 'y'], ['s0']) },
    } as unknown as AppState
    const restored = restoreDayTasks(before, current, TODAY)
    expect(restored.days[TODAY]!.tasks.map((t) => t.id)).toEqual(['A', 'B'])
    expect(restored.days[TODAY]!.deepWorkSessions.map((s) => s.id)).toEqual(['s1'])
    // Another day is never touched.
    expect(restored.days[OTHER]).toBe(current.days[OTHER])
  })

  it('a day the snapshot never had is left as it is', () => {
    const current = { days: { [TODAY]: day(TODAY, ['B', 'A'], ['s1']) } } as unknown as AppState
    expect(restoreDayTasks(before, current, '2026-12-10')).toBe(current)
  })
})

describe('isForeignChange: a change the planner did not make voids the offer (review round 1)', () => {
  const TODAY = '2026-12-09'
  const base = { days: { [TODAY]: day(TODAY, ['A']) }, activeDays: [TODAY], habitDefinitions: [] } as unknown as AppState

  it('a remote merge that replaced a day is foreign', () => {
    const merged = { ...base, days: { ...base.days, [TODAY]: day(TODAY, ['A'], ['remote']) } } as AppState
    expect(isForeignChange(base, merged)).toBe(true)
  })

  it('a remote day arriving for a new date is foreign', () => {
    const merged = { ...base, days: { ...base.days, '2026-12-01': day('2026-12-01', ['z']) } } as AppState
    expect(isForeignChange(base, merged)).toBe(true)
  })

  it('a settings value from the server is foreign', () => {
    expect(isForeignChange(base, { ...base, habitDefinitions: [{ id: 'h', label: 'Run' }] } as AppState)).toBe(true)
  })

  it('a remote pass that applied nothing (copied days, recomputed activeDays) is not', () => {
    const noop = { ...base, days: { ...base.days }, activeDays: [TODAY] } as AppState
    expect(isForeignChange(base, noop)).toBe(false)
    expect(isForeignChange(base, base)).toBe(false)
  })
})
