import { describe, expect, test } from 'vitest'
import { dayCounts, showedUp, summaryTaskCount } from './challengeDayRule'

const empty = { top3: [], tasksTotal: 0, privateCount: 0 }

describe('summaryTaskCount', () => {
  test('Top 3, other tasks and private tasks add up', () => {
    expect(summaryTaskCount(empty)).toBe(0)
    expect(summaryTaskCount({ ...empty, top3: [{ title: 'a', isDone: false }] })).toBe(1)
    expect(summaryTaskCount({ ...empty, tasksTotal: 4 })).toBe(4)
    expect(summaryTaskCount({ ...empty, privateCount: 2 })).toBe(2)
    expect(summaryTaskCount({ top3: [1, 2, 3], tasksTotal: 2, privateCount: 1 })).toBe(6)
  })
  test('a missing, partial or forged-negative summary counts nothing extra', () => {
    expect(summaryTaskCount(null)).toBe(0)
    expect(summaryTaskCount(undefined)).toBe(0)
    expect(summaryTaskCount({})).toBe(0)
    expect(summaryTaskCount({ top3: [], tasksTotal: -3, privateCount: Number.NaN })).toBe(0)
  })
  test('a row from before 7 Nov 2026, with counts and no task list, still counts', () => {
    expect(summaryTaskCount({ top3: [], tasksTotal: 5, privateCount: 0 })).toBe(5)
  })
})

describe('dayCounts', () => {
  const tasks = { ...empty, tasksTotal: 1 }
  test('a lock-in with a task counts, with no check-in', () => {
    expect(dayCounts({ planSetAt: 1, summary: tasks })).toBe(true)
  })
  test('a check-in with a task counts, with no lock-in', () => {
    expect(dayCounts({ checkinAt: 1, summary: tasks })).toBe(true)
  })
  test('both acts on an empty day do not count', () => {
    expect(dayCounts({ planSetAt: 1, checkinAt: 2, summary: empty })).toBe(false)
    expect(showedUp({ planSetAt: 1, summary: empty })).toBe(true)
  })
  test('tasks without either act do not count', () => {
    expect(dayCounts({ summary: tasks })).toBe(false)
    expect(dayCounts({ planSetAt: null, checkinAt: null, summary: tasks })).toBe(false)
  })
  test('no row does not count', () => {
    expect(dayCounts(undefined)).toBe(false)
    expect(dayCounts(null)).toBe(false)
  })
})
