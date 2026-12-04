/**
 * domain/blockStrip.ts
 *
 * The maths behind every row of blocks drawn outside the task row: Review's
 * day rows, the phone Focus strip and the challenge's planned-time meter.
 *
 * A strip is a row of equal blocks, each standing for the same number of
 * minutes, filled from the left: first the solid part (earned on the timer, or
 * simply "done"), then the faded part (logged by hand). Solid always comes
 * first, so earned work is one unbroken run, as on the task row.
 */

export const BLOCK_MINUTES = 30

/** How much of one block is filled, each from 0 to 1; `solid + faded` never passes 1. */
export interface BlockFill {
  solid: number
  faded: number
  /** Relative width; left out, every block is the same width. */
  grow?: number
  /** Past the plan: drawn in the warning colour, as on the task row. */
  over?: boolean
}

export interface BlockScale {
  blocks: number
  minutesPerBlock: number
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

/**
 * One scale for a set of rows, so the rows can be compared by eye.
 *
 * A block is 30 minutes while the longest row fits in `maxBlocks` of them.
 * Past that the count stays at `maxBlocks` and each block stands for more,
 * rounded up to a quarter of an hour, and the caller says so.
 */
export function blockScale(maxMinutes: number, minBlocks = 10, maxBlocks = 16): BlockScale {
  const needed = Math.ceil(Math.max(0, maxMinutes) / BLOCK_MINUTES)
  if (needed <= maxBlocks) return { blocks: Math.max(minBlocks, needed), minutesPerBlock: BLOCK_MINUTES }
  return { blocks: maxBlocks, minutesPerBlock: Math.ceil(maxMinutes / maxBlocks / 15) * 15 }
}

/** The fill of each block for `solidMinutes` followed by `fadedMinutes`. */
export function blockFills(
  solidMinutes: number,
  fadedMinutes: number,
  blocks: number,
  minutesPerBlock = BLOCK_MINUTES,
): BlockFill[] {
  const solidEnd = Math.max(0, solidMinutes)
  const fadedEnd = solidEnd + Math.max(0, fadedMinutes)
  return Array.from({ length: Math.max(0, blocks) }, (_, index) => {
    const start = index * minutesPerBlock
    const solid = clamp01((solidEnd - start) / minutesPerBlock)
    const filled = clamp01((fadedEnd - start) / minutesPerBlock)
    return { solid, faded: Math.max(0, filled - solid) }
  })
}

/** A share (0 to 100) spread over `blocks` equal blocks, for a meter that has no minutes to show. */
export function percentFills(percent: number, blocks: number): BlockFill[] {
  return blockFills(Math.min(100, Math.max(0, percent)), 0, blocks, 100 / blocks)
}

/**
 * The line under the weekly goal: what is left, and how long there is to do it.
 * Null for a week that is not the current one, where "left" means nothing.
 */
export function weekGoalLine(workedMinutes: number, goalHours: number, daysAfterToday: number | null): string | null {
  if (daysAfterToday === null || goalHours <= 0) return null
  const leftMinutes = Math.round(goalHours * 60 - workedMinutes)
  if (leftMinutes <= 0) return 'Goal met this week.'
  const hours = leftMinutes / 60
  const left = Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`
  if (daysAfterToday <= 0) return `${left} to go. Today is the last day.`
  return `${left} to go. ${daysAfterToday} ${daysAfterToday === 1 ? 'day' : 'days'} left after today.`
}

/** The parts of a task's progress row this file needs (`TaskProgress` fits). */
export interface ProgressRow {
  blockMinutes: number
  slots: { capacityMinutes: number; timerMinutes: number; manualMinutes: number; isOverflow: boolean }[]
}

/**
 * A task's row as it will look once the running block is banked: the row on
 * Today plus `liveMinutes` of the block in flight.
 *
 * Earned minutes (banked and live) fill from the left, hand-logged minutes
 * after them, exactly as `computeTaskProgress` pours them. Whatever passes the
 * plan becomes extra blocks marked `over`. A short trailing block is drawn
 * narrow (`grow`), as on the task row.
 */
export function liveProgressFills(row: ProgressRow, liveMinutes: number): BlockFill[] {
  const block = row.blockMinutes > 0 ? row.blockMinutes : BLOCK_MINUTES
  let earned = Math.max(0, liveMinutes)
  let manual = 0
  for (const slot of row.slots) {
    earned += slot.timerMinutes
    manual += slot.manualMinutes
  }
  const capacities = row.slots.filter((slot) => !slot.isOverflow).map((slot) => slot.capacityMinutes)
  const planned = capacities.reduce((a, b) => a + b, 0)
  for (let over = earned + manual - planned; over > 0; over -= block) capacities.push(block)

  let start = 0
  return capacities.map((capacity, index) => {
    const solid = clamp01((earned - start) / capacity)
    const filled = clamp01((earned + manual - start) / capacity)
    start += capacity
    const fill: BlockFill = { solid, faded: Math.max(0, filled - solid), grow: capacity / block }
    if (index >= row.slots.filter((slot) => !slot.isOverflow).length) fill.over = true
    return fill
  })
}
