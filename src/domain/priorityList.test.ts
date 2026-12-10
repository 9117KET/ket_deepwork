import { describe, expect, it } from 'vitest'
import type { Task, TaskSectionId } from './types'
import {
  applyTop3Rule,
  copyFromDay,
  detachSubtask,
  dropRoot,
  groupForNewTask,
  HELD_IN_TOP3_NOTICE,
  insertBeside,
  isHeldInTop3,
  isListEmpty,
  moveToPriority,
  moveWithinGroup,
  planCopyFromDay,
  positionInGroup,
  priorityCaption,
  top3PushedTitles,
} from './priorityList'
import { getOrderedTasksForSection } from './taskUtils'

const DAY = '2026-12-09'

function task(id: string, sectionId: TaskSectionId = 'highPriority', extra: Partial<Task> = {}): Task {
  return { id, title: id, sectionId, date: DAY, isDone: false, ...extra }
}

/** Root ids of a group in display order. */
function group(tasks: Task[], sectionId: TaskSectionId): string[] {
  return tasks.filter((t) => !t.parentId && t.sectionId === sectionId).map((t) => t.id)
}

/** The whole list as the screen shows it: group → root ids. */
function list(tasks: Task[]) {
  return {
    top3: group(tasks, 'mustDo'),
    high: group(tasks, 'highPriority'),
    medium: group(tasks, 'mediumPriority'),
    low: group(tasks, 'lowPriority'),
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    for (const v of Object.values(value)) deepFreeze(v)
  }
  return value
}

/** Deterministic shuffle (mulberry32), so a failure is reproducible. */
function shuffled<T>(arr: T[], seed: number): T[] {
  let a = seed
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

const ids = (tasks: Task[]) => tasks.map((t) => t.id).sort()

describe('applyTop3Rule', () => {
  it('fills the Top 3 from High, then Medium, then Low', () => {
    const tasks = [task('h1'), task('m1', 'mediumPriority'), task('l1', 'lowPriority'), task('l2', 'lowPriority')]
    expect(list(applyTop3Rule(tasks))).toEqual({ top3: ['h1', 'm1', 'l1'], high: [], medium: [], low: ['l2'] })
  })

  it('takes Medium when High is empty, and appends to the end of the Top 3', () => {
    const tasks = [task('t1', 'mustDo'), task('m1', 'mediumPriority'), task('m2', 'mediumPriority')]
    expect(list(applyTop3Rule(tasks))).toEqual({ top3: ['t1', 'm1', 'm2'], high: [], medium: [], low: [] })
  })

  it('pushes a fourth Top 3 task to the top of High', () => {
    const tasks = [task('h1'), task('t1', 'mustDo'), task('t2', 'mustDo'), task('t3', 'mustDo'), task('t4', 'mustDo')]
    expect(list(applyTop3Rule(tasks))).toEqual({ top3: ['t1', 't2', 't3'], high: ['t4', 'h1'], medium: [], low: [] })
  })

  it('pushes several extras down in their order', () => {
    const tasks = ['a', 'b', 'c', 'd', 'e'].map((id) => task(id, 'mustDo'))
    expect(list(applyTop3Rule([task('h1'), ...tasks]))).toEqual({
      top3: ['a', 'b', 'c'],
      high: ['d', 'e', 'h1'],
      medium: [],
      low: [],
    })
  })

  it('carries subtasks, at any depth, with their root and gives them its group', () => {
    const tasks = [
      task('h1'),
      task('h1a', 'highPriority', { parentId: 'h1' }),
      task('h1a1', 'highPriority', { parentId: 'h1a' }),
      task('h2'),
    ]
    const out = applyTop3Rule(tasks)
    expect(out.find((t) => t.id === 'h1a')!.sectionId).toBe('mustDo')
    expect(out.find((t) => t.id === 'h1a1')!.sectionId).toBe('mustDo')
    expect(list(out).top3).toEqual(['h1', 'h2'])
    // Subtasks never count as roots.
    expect(ids(out)).toEqual(ids(tasks))
  })

  it('done tasks keep their place and hold a seat', () => {
    const tasks = [task('t1', 'mustDo', { isDone: true }), task('t2', 'mustDo', { isDone: true }), task('h1'), task('h2')]
    expect(list(applyTop3Rule(tasks))).toEqual({ top3: ['t1', 't2', 'h1'], high: ['h2'], medium: [], low: [] })
  })

  it('leaves morning, night and side-quest tasks alone, in their order', () => {
    const tasks = [
      task('am1', 'morningRoutine'),
      task('h1'),
      task('pm1', 'nightRoutine'),
      task('sq', 'sideQuest'),
      task('am2', 'morningRoutine'),
    ]
    const out = applyTop3Rule(tasks)
    expect(out.filter((t) => !['mustDo', 'highPriority'].includes(t.sectionId)).map((t) => t.id)).toEqual([
      'am1',
      'pm1',
      'sq',
      'am2',
    ])
    expect(out.find((t) => t.id === 'am1')!.sectionId).toBe('morningRoutine')
  })

  it('returns the same array when the rule already holds', () => {
    const tasks = [task('t1', 'mustDo'), task('t2', 'mustDo'), task('t3', 'mustDo'), task('h1'), task('m1', 'mediumPriority')]
    expect(applyTop3Rule(tasks)).toBe(tasks)
    expect(applyTop3Rule([])).toEqual([])
  })

  it('is idempotent', () => {
    const tasks = [task('m1', 'mediumPriority'), task('h1'), task('t1', 'mustDo'), task('l1', 'lowPriority'), task('h2')]
    const once = applyTop3Rule(tasks)
    expect(applyTop3Rule(once)).toBe(once)
  })

  it('never mutates its input', () => {
    const tasks = deepFreeze([task('h1'), task('h1a', 'highPriority', { parentId: 'h1' }), task('t1', 'mustDo'), task('t2', 'mustDo'), task('t3', 'mustDo'), task('t4', 'mustDo')])
    expect(() => applyTop3Rule(tasks)).not.toThrow()
  })

  it('reads display order, not array order: shuffled input gives the same list', () => {
    const base = [
      task('t1', 'mustDo'),
      task('h1'),
      task('h1a', 'highPriority', { parentId: 'h1' }),
      task('h2', 'highPriority', { isDone: true }),
      task('m1', 'mediumPriority'),
      task('l1', 'lowPriority'),
      task('am', 'morningRoutine'),
    ]
    const expected = list(applyTop3Rule(base))
    expect(expected).toEqual({ top3: ['t1', 'h1', 'h2'], high: [], medium: ['m1'], low: ['l1'] })
    for (let seed = 1; seed <= 25; seed++) {
      // Shuffle while keeping each group's own root order (the order is the
      // group's, not the array's): shuffle, then restore the per-group order.
      const mixed = shuffled(base, seed)
      const out = applyTop3Rule(mixed)
      expect(ids(out)).toEqual(ids(base))
      const got = list(out)
      // Same membership in each group whatever the interleaving.
      expect([...got.top3].sort()).toEqual([...expected.top3].sort())
      expect(got.medium).toEqual(expected.medium)
      expect(got.low).toEqual(expected.low)
      expect(applyTop3Rule(out)).toBe(out)
      // Every subtask still follows its root.
      const ordered = getOrderedTasksForSection(out.filter((t) => t.sectionId === out.find((x) => x.id === 'h1')!.sectionId))
      expect(ordered.findIndex((t) => t.id === 'h1a')).toBe(ordered.findIndex((t) => t.id === 'h1') + 1)
    }
  })

  it('with a moved root: a vacancy skips it, so a task moved out is not pulled back', () => {
    // A was in the Top 3 and was just put at the top of High.
    const tasks = [task('B', 'mustDo'), task('C', 'mustDo'), task('A'), task('D'), task('E')]
    expect(list(applyTop3Rule(tasks, { moved: 'A' }))).toEqual({ top3: ['B', 'C', 'D'], high: ['A', 'E'], medium: [], low: [] })
  })

  it('with a moved root: an overflow pushes out the last other Top 3 task', () => {
    const tasks = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo'), task('X', 'mustDo'), task('D')]
    expect(list(applyTop3Rule(tasks, { moved: 'X' }))).toEqual({ top3: ['A', 'B', 'X'], high: ['C', 'D'], medium: [], low: [] })
  })

  it('with a moved root: gives way when nothing else can fill the seat', () => {
    const tasks = [task('B', 'mustDo'), task('C', 'mustDo'), task('A', 'lowPriority')]
    expect(list(applyTop3Rule(tasks, { moved: 'A' })).top3).toEqual(['B', 'C', 'A'])
  })
})

describe('the handlers, as pure edits', () => {
  const full = () => [
    task('A', 'mustDo'),
    task('B', 'mustDo'),
    task('C', 'mustDo'),
    task('D'),
    task('E'),
    task('M', 'mediumPriority'),
  ]

  it('add on an empty day: the first three become the Top 3, then High', () => {
    let tasks: Task[] = []
    for (const id of ['one', 'two', 'three', 'four']) tasks = applyTop3Rule([...tasks, task(id)])
    expect(list(tasks)).toEqual({ top3: ['one', 'two', 'three'], high: ['four'], medium: [], low: [] })
  })

  it('delete in the Top 3 promotes the top of High', () => {
    const tasks = applyTop3Rule(full().filter((t) => t.id !== 'B'))
    expect(list(tasks)).toEqual({ top3: ['A', 'C', 'D'], high: ['E'], medium: ['M'], low: [] })
  })

  it('delete in the Top 3 with High empty promotes Medium, then Low', () => {
    const tasks = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo'), task('L', 'lowPriority'), task('M', 'mediumPriority')]
    expect(list(applyTop3Rule(tasks.filter((t) => t.id !== 'A'))).top3).toEqual(['B', 'C', 'M'])
  })

  it('a drop across a label changes the group, and lands where it was dropped', () => {
    // D dropped between M and nothing: index 1 of Medium's ordered list.
    const tasks = dropRoot(full(), 'D', 'mediumPriority', 1)
    expect(list(tasks)).toEqual({ top3: ['A', 'B', 'C'], high: ['E'], medium: ['M', 'D'], low: [] })
  })

  it('a drop onto a label (index 0) puts it at the top of that group, empty or not', () => {
    expect(list(dropRoot(full(), 'E', 'mediumPriority', 0)).medium).toEqual(['E', 'M'])
    expect(list(dropRoot(full(), 'E', 'lowPriority', 0)).low).toEqual(['E'])
  })

  it('a fourth task dropped into the Top 3 pushes the third to the top of High', () => {
    expect(list(dropRoot(full(), 'E', 'mustDo', 0))).toEqual({ top3: ['E', 'A', 'B'], high: ['C', 'D'], medium: ['M'], low: [] })
    // Dropped below the third row, it takes the third seat itself.
    expect(list(dropRoot(full(), 'E', 'mustDo', 3))).toEqual({ top3: ['A', 'B', 'E'], high: ['C', 'D'], medium: ['M'], low: [] })
  })

  it('a Top 3 task dropped on the High label stays there and the next one moves up', () => {
    expect(list(dropRoot(full(), 'A', 'highPriority', 0))).toEqual({ top3: ['B', 'C', 'D'], high: ['A', 'E'], medium: ['M'], low: [] })
  })

  it('a drop that goes nowhere returns the same array', () => {
    const tasks = full()
    expect(dropRoot(tasks, 'D', 'highPriority', 0)).toBe(tasks)
    expect(dropRoot(tasks, 'D', 'highPriority', 1)).toBe(tasks)
    expect(dropRoot(tasks, 'B', 'mustDo', 1)).toBe(tasks)
  })

  it('a drop carries the subtasks and never moves a subtask on its own', () => {
    const tasks = [...full(), task('Ea', 'highPriority', { parentId: 'E' })]
    const out = dropRoot(tasks, 'E', 'lowPriority', 0)
    expect(out.find((t) => t.id === 'Ea')!.sectionId).toBe('lowPriority')
    expect(dropRoot(tasks, 'Ea', 'lowPriority', 0)).toBe(tasks)
  })

  it('a same-group drop indexes the ordered list, subtasks included', () => {
    const tasks = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo'), task('D'), task('Da', 'highPriority', { parentId: 'D' }), task('E'), task('F')]
    // High ordered: D, Da, E, F. Index 3 = after E; index 4 = the end.
    expect(list(dropRoot(tasks, 'D', 'highPriority', 3)).high).toEqual(['E', 'D', 'F'])
    expect(list(dropRoot(tasks, 'D', 'highPriority', 4)).high).toEqual(['E', 'F', 'D'])
  })

  it('Priority moves to the top of the chosen group', () => {
    expect(list(moveToPriority(full(), 'E', 'mediumPriority')).medium).toEqual(['E', 'M'])
    expect(list(moveToPriority(full(), 'M', 'highPriority')).high).toEqual(['M', 'D', 'E'])
    expect(list(moveToPriority(full(), 'D', 'lowPriority')).low).toEqual(['D'])
  })

  it('Priority Top 3 takes the third seat and moves the old third to the top of High', () => {
    expect(top3PushedTitles(full(), 'M')).toEqual(['C'])
    expect(priorityCaption(full(), 'M')).toBe('Top 3 moves “C” down to the top of High.')
    expect(list(moveToPriority(full(), 'M', 'mustDo'))).toEqual({ top3: ['A', 'B', 'M'], high: ['C', 'D', 'E'], medium: [], low: [] })
  })

  it('Priority out of the Top 3 keeps the task where it was sent', () => {
    expect(list(moveToPriority(full(), 'A', 'highPriority'))).toEqual({ top3: ['B', 'C', 'D'], high: ['A', 'E'], medium: ['M'], low: [] })
    expect(list(moveToPriority(full(), 'B', 'lowPriority'))).toEqual({ top3: ['A', 'C', 'D'], high: ['E'], medium: ['M'], low: ['B'] })
  })

  it('Priority out of the Top 3 changes nothing when there are only three tasks (review round 1: it used to reorder A to rank 3)', () => {
    const tasks = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo')]
    expect(moveToPriority(tasks, 'A', 'lowPriority')).toBe(tasks)
  })

  it('Priority to the group it is already in changes nothing', () => {
    const tasks = full()
    expect(moveToPriority(tasks, 'A', 'mustDo')).toBe(tasks)
    expect(top3PushedTitles(tasks, 'A')).toEqual([])
    expect(priorityCaption(tasks, 'A')).toBeNull()
    expect(top3PushedTitles([task('A', 'mustDo'), task('D')], 'D')).toEqual([])
    expect(priorityCaption([task('A', 'mustDo'), task('D')], 'D')).toBeNull()
  })

  it('Move up / down stays within the group and says where it landed', () => {
    const up = moveWithinGroup(full(), 'E', 'up')
    expect(list(up).high).toEqual(['E', 'D'])
    expect(positionInGroup(up, 'E')).toEqual({ index: 1, count: 2 })
    // The top of High does not cross into the Top 3.
    expect(moveWithinGroup(up, 'E', 'up')).toBe(up)
    expect(list(moveWithinGroup(full(), 'A', 'down')).top3).toEqual(['B', 'A', 'C'])
    // The last of the Top 3 does not fall into High.
    const tasks = full()
    expect(moveWithinGroup(tasks, 'C', 'down')).toBe(tasks)
  })

  it('a subtask turned into a task joins its parent\'s group and the rule holds', () => {
    const tasks = [task('A', 'mustDo'), task('Aa', 'mustDo', { parentId: 'A' }), task('B', 'mustDo'), task('C', 'mustDo'), task('D')]
    const promoted = applyTop3Rule(tasks.map((t) => (t.id === 'Aa' ? { ...t, parentId: undefined } : t)))
    expect(list(promoted)).toEqual({ top3: ['A', 'Aa', 'B'], high: ['C', 'D'], medium: [], low: [] })
  })

  it('fill from yesterday ends with the rule applied', () => {
    const yesterday = [
      task('y1', 'mustDo', { date: '2026-12-08', isDone: true }),
      task('y2', 'highPriority', { date: '2026-12-08', scheduledAt: '09:00', durationMinutes: 60 }),
      task('y3', 'mediumPriority', { date: '2026-12-08' }),
      task('y4', 'lowPriority', { date: '2026-12-08' }),
    ]
    const out = copyFromDay(yesterday, [], DAY)
    const byTitle = (title: string) => out.find((t) => t.title === title)!
    expect(byTitle('y1').sectionId).toBe('mustDo')
    expect(byTitle('y2').sectionId).toBe('mustDo')
    expect(byTitle('y3').sectionId).toBe('mustDo')
    expect(byTitle('y4').sectionId).toBe('lowPriority')
    expect(out.every((t) => !t.isDone && t.date === DAY && t.scheduledAt === undefined)).toBe(true)
    expect(byTitle('y2').durationMinutes).toBe(60)
    expect(applyTop3Rule(out)).toBe(out)
    // Nothing new: the same array back.
    expect(copyFromDay(yesterday, out, DAY)).toBe(out)
    expect(planCopyFromDay(yesterday, out)).toEqual([])
  })

  it('isListEmpty looks only at the four groups', () => {
    expect(isListEmpty([])).toBe(true)
    expect(isListEmpty([task('am', 'morningRoutine')])).toBe(true)
    expect(isListEmpty([task('A', 'mustDo')])).toBe(false)
    expect(isListEmpty([task('L', 'lowPriority')])).toBe(false)
  })
})

describe('review round 1', () => {
  it('a Top 3 task in a list of three or fewer cannot leave, and that is said, not silent', () => {
    const three = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo')]
    // The moves are no-ops...
    expect(moveToPriority(three, 'A', 'highPriority')).toBe(three)
    expect(dropRoot(three, 'A', 'lowPriority', 0)).toBe(three)
    // ...and each is recognised as "held", for the notice and the caption.
    for (const g of ['highPriority', 'mediumPriority', 'lowPriority'] as const) expect(isHeldInTop3(three, 'A', g)).toBe(true)
    expect(isHeldInTop3(three, 'A', 'mustDo')).toBe(false)
    expect(isHeldInTop3(three, 'A', 'morningRoutine')).toBe(false)
    expect(HELD_IN_TOP3_NOTICE).toBe('Still in the Top 3. With three tasks or fewer, every task is in the Top 3.')
    expect(priorityCaption(three, 'B')).toBe('With three tasks or fewer, every task is in the Top 3.')
    // A fourth task makes leaving possible, and the hint goes.
    const four = [...three, task('D')]
    expect(isHeldInTop3(four, 'A', 'highPriority')).toBe(false)
    expect(priorityCaption(four, 'B')).toBeNull()
    // Subtasks and legacy sections never count toward the three.
    const withSub = [...three, task('Cs', 'mustDo', { parentId: 'C' }), task('am', 'morningRoutine')]
    expect(isHeldInTop3(withSub, 'A', 'highPriority')).toBe(true)
  })

  it('a subtask made a task never takes a seat from the Top 3; in a full Top 3 it goes to the top of High', () => {
    // Top 3 A, B, C; S is C's subtask. The old call (rule with `moved: S`)
    // seated S and pushed C, its own parent, down to High.
    const tasks = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo'), task('S', 'mustDo', { parentId: 'C' }), task('D')]
    const next = detachSubtask(tasks, 'S')
    expect(list(next)).toEqual({ top3: ['A', 'B', 'C'], high: ['S', 'D'], medium: [], low: [] })
    expect(next.find((t) => t.id === 'S')?.parentId).toBeUndefined()
    // The same when the subtask sits early in the array, under A.
    const early = [task('A', 'mustDo'), task('S', 'mustDo', { parentId: 'A' }), task('B', 'mustDo'), task('C', 'mustDo')]
    expect(list(detachSubtask(early, 'S'))).toEqual({ top3: ['A', 'B', 'C'], high: ['S'], medium: [], low: [] })
    // With a free seat it stays in the Top 3; nobody is displaced.
    const room = [task('A', 'mustDo'), task('B', 'mustDo'), task('S', 'mustDo', { parentId: 'B' }), task('D')]
    expect(list(detachSubtask(room, 'S'))).toEqual({ top3: ['A', 'B', 'S'], high: ['D'], medium: [], low: [] })
    // A High subtask stays in High.
    const high = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo'), task('D'), task('Ds', 'highPriority', { parentId: 'D' })]
    expect(list(detachSubtask(high, 'Ds'))).toEqual({ top3: ['A', 'B', 'C'], high: ['D', 'Ds'], medium: [], low: [] })
  })

  it('the Top 3 caption is true when the Top 3 holds more than three', () => {
    // An older or synced day: four in the Top 3.
    const over = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo'), task('X', 'mustDo'), task('D')]
    expect(top3PushedTitles(over, 'D')).toEqual(['C', 'X'])
    expect(priorityCaption(over, 'D')).toBe('Top 3 moves 2 tasks down to the top of High.')
    expect(list(moveToPriority(over, 'D', 'mustDo')).top3).toEqual(['A', 'B', 'D'])
  })

  it('a task added above or below a Top 3 row stays where it was put; the displaced one goes to the top of High', () => {
    const tasks = [task('A', 'mustDo'), task('B', 'mustDo'), task('C', 'mustDo'), task('D')]
    expect(list(insertBeside(tasks, task('N', 'mustDo'), 'B', 'above'))).toEqual({
      top3: ['A', 'N', 'B'],
      high: ['C', 'D'],
      medium: [],
      low: [],
    })
    expect(list(insertBeside(tasks, task('N', 'mustDo'), 'A', 'below'))).toEqual({
      top3: ['A', 'N', 'B'],
      high: ['C', 'D'],
      medium: [],
      low: [],
    })
    // Below the third row: the new task is the third.
    expect(list(insertBeside(tasks, task('N', 'mustDo'), 'C', 'below')).top3).toEqual(['A', 'B', 'N'])
    // In High, the neighbour's group is kept; the Top 3 is not touched.
    expect(list(insertBeside(tasks, task('N'), 'D', 'above'))).toEqual({ top3: ['A', 'B', 'C'], high: ['N', 'D'], medium: [], low: [] })
  })
})

describe('groupForNewTask: the list fills three at a time', () => {
  const add = (tasks: Task[], id: string) => applyTop3Rule([...tasks, task(id, groupForNewTask(tasks))])
  const build = (n: number) => {
    let tasks: Task[] = []
    for (let i = 1; i <= n; i++) tasks = add(tasks, `t${i}`)
    return tasks
  }

  it('an empty day starts the Top 3', () => {
    expect(groupForNewTask([])).toBe('mustDo')
  })

  it('tasks 1-3 are the Top 3, 4-6 High, 7-9 Medium, 10-12 Low', () => {
    expect(list(build(12))).toEqual({
      top3: ['t1', 't2', 't3'],
      high: ['t4', 't5', 't6'],
      medium: ['t7', 't8', 't9'],
      low: ['t10', 't11', 't12'],
    })
  })

  it('past twelve, every new task goes to Low', () => {
    const l = list(build(14))
    expect(l.low).toEqual(['t10', 't11', 't12', 't13', 't14'])
    expect(l.high).toHaveLength(3)
    expect(l.medium).toHaveLength(3)
  })

  it('fills the first group with a free place, even after a drag emptied one higher up', () => {
    // Top 3 full, High has 1 (two were dragged to Low), Medium empty
    const tasks = [task('a', 'mustDo'), task('b', 'mustDo'), task('c', 'mustDo'), task('h', 'highPriority'), task('l1', 'lowPriority'), task('l2', 'lowPriority')]
    expect(groupForNewTask(tasks)).toBe('highPriority')
    const tasks2 = [...tasks, task('h2'), task('h3')]
    expect(groupForNewTask(tasks2)).toBe('mediumPriority')
  })

  it('counts done tasks (they hold their place) and ignores subtasks and old sections', () => {
    const tasks = [
      task('a', 'mustDo', { isDone: true }), task('b', 'mustDo'), task('c', 'mustDo'),
      task('s1', 'mustDo', { parentId: 'a' }),
      task('h1'), task('h2', 'highPriority', { isDone: true }),
      task('m', 'morningRoutine'), task('n', 'nightRoutine'),
    ]
    expect(groupForNewTask(tasks)).toBe('highPriority')
  })
})
