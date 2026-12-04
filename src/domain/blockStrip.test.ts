import { describe, expect, it } from 'vitest'
import { blockFills, blockScale, liveProgressFills, percentFills, weekGoalLine } from './blockStrip'
import { computeTaskProgress } from './taskProgress'
import type { DeepWorkSession, Task } from './types'

describe('blockFills', () => {
  it('fills solid first, then faded, across block edges', () => {
    expect(blockFills(45, 30, 4)).toEqual([
      { solid: 1, faded: 0 },
      { solid: 0.5, faded: 0.5 },
      { solid: 0, faded: 0.5 },
      { solid: 0, faded: 0 },
    ])
  })

  it('never fills past the last block', () => {
    expect(blockFills(120, 60, 2)).toEqual([
      { solid: 1, faded: 0 },
      { solid: 1, faded: 0 },
    ])
  })

  it('treats negative minutes as none and an empty day as empty blocks', () => {
    expect(blockFills(-10, -5, 2)).toEqual([
      { solid: 0, faded: 0 },
      { solid: 0, faded: 0 },
    ])
  })

  it('uses the given minutes per block', () => {
    expect(blockFills(45, 0, 2, 45)).toEqual([
      { solid: 1, faded: 0 },
      { solid: 0, faded: 0 },
    ])
  })
})

describe('blockScale', () => {
  it('keeps 30-minute blocks and at least ten of them for an ordinary week', () => {
    expect(blockScale(0)).toEqual({ blocks: 10, minutesPerBlock: 30 })
    expect(blockScale(210)).toEqual({ blocks: 10, minutesPerBlock: 30 })
    expect(blockScale(390)).toEqual({ blocks: 13, minutesPerBlock: 30 })
    expect(blockScale(480)).toEqual({ blocks: 16, minutesPerBlock: 30 })
  })

  it('past sixteen blocks each block stands for more, and the longest day still fits', () => {
    const scale = blockScale(600)
    expect(scale).toEqual({ blocks: 16, minutesPerBlock: 45 })
    expect(scale.blocks * scale.minutesPerBlock).toBeGreaterThanOrEqual(600)
  })
})

describe('percentFills', () => {
  it('spreads a share over equal blocks', () => {
    expect(percentFills(50, 8).map((f) => f.solid)).toEqual([1, 1, 1, 1, 0, 0, 0, 0])
    expect(percentFills(100, 8).every((f) => f.solid === 1)).toBe(true)
    expect(percentFills(0, 8).every((f) => f.solid === 0)).toBe(true)
    expect(percentFills(140, 4).every((f) => f.solid === 1)).toBe(true)
  })
})

describe('weekGoalLine', () => {
  it('says what is left and how many days remain', () => {
    expect(weekGoalLine(810, 20, 2)).toBe('6.5h to go. 2 days left after today.')
    expect(weekGoalLine(1140, 20, 1)).toBe('1h to go. 1 day left after today.')
    expect(weekGoalLine(0, 20, 0)).toBe('20h to go. Today is the last day.')
  })

  it('says the goal is met, and nothing for another week or no goal', () => {
    expect(weekGoalLine(1200, 20, 3)).toBe('Goal met this week.')
    expect(weekGoalLine(600, 20, null)).toBeNull()
    expect(weekGoalLine(600, 0, 3)).toBeNull()
  })
})

describe('liveProgressFills', () => {
  const task = (durationMinutes: number): Task => ({ id: 't', title: 'Report', isDone: false, sectionId: 'highPriority', date: '2026-12-04', durationMinutes })
  const earned = (minutes: number): DeepWorkSession =>
    ({ id: `e${minutes}`, label: 'x', durationMinutes: minutes, startedAt: '2026-12-04T09:00:00.000Z', finishedAt: '2026-12-04T10:00:00.000Z', taskId: 't' })
  const byHand = (minutes: number): DeepWorkSession =>
    ({ id: `m${minutes}`, label: 'x', durationMinutes: minutes, startedAt: '2026-12-04T09:00:00.000Z', source: 'manual', loggedAt: '2026-12-04T11:00:00.000Z', taskId: 't' })
  const shape = (fills: ReturnType<typeof liveProgressFills>) => fills.map((f) => [f.solid, f.faded, f.over === true])

  it('with nothing live it is the row on Today', () => {
    const row = computeTaskProgress(task(120), [earned(30), byHand(30)], 30)!
    expect(shape(liveProgressFills(row, 0))).toEqual([
      [1, 0, false],
      [0, 1, false],
      [0, 0, false],
      [0, 0, false],
    ])
  })

  it('the block in flight extends the earned run, and hand-logged time moves after it', () => {
    const row = computeTaskProgress(task(120), [earned(30), byHand(30)], 30)!
    expect(shape(liveProgressFills(row, 15))).toEqual([
      [1, 0, false],
      [0.5, 0.5, false],
      [0, 0.5, false],
      [0, 0, false],
    ])
  })

  it('matches the row computed after the block is banked', () => {
    const before = computeTaskProgress(task(90), [earned(45)], 45)!
    const after = computeTaskProgress(task(90), [earned(45), earned(20)], 45)!
    expect(shape(liveProgressFills(before, 20))).toEqual(shape(liveProgressFills(after, 0)))
  })

  it('work past the plan becomes extra blocks marked over', () => {
    const row = computeTaskProgress(task(30), [earned(30)], 30)!
    expect(shape(liveProgressFills(row, 45))).toEqual([
      [1, 0, false],
      [1, 0, true],
      [0.5, 0, true],
    ])
  })

  it('a short trailing block is narrower', () => {
    const row = computeTaskProgress(task(60), [], 45)!
    expect(liveProgressFills(row, 0).map((f) => f.grow)).toEqual([1, 15 / 45])
  })
})
