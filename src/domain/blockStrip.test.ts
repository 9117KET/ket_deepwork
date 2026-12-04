import { describe, expect, it } from 'vitest'
import { blockFills, blockScale, percentFills, weekGoalLine } from './blockStrip'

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
