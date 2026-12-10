/**
 * domain/priorityList.ts
 *
 * Today's one list: the Top 3, then High, Medium and Low, each under a thin
 * label. Priority lives in `Task.sectionId` and order within a group is array
 * order, as it always was; nothing new is stored.
 *
 * The rule (`applyTop3Rule`): the first three roots of the list are the Top 3,
 * and no other root is. It runs only inside a structural edit (add, delete,
 * move, drop, reorder, fill, priority change), in the same state update, and
 * never on render, hydration, sync or a tick. So a day planned before the rule
 * keeps whatever it held until someone edits it.
 *
 * The edits here are pure `(tasks, …) => tasks` functions so the handlers in
 * `useTaskHandlers` stay thin and every one of them is unit-tested. Each
 * returns the input array itself when nothing changes, which is how a caller
 * knows not to offer an Undo for a drop that went nowhere.
 */

import type { Task, TaskSectionId } from './types'
import { cloneTasksForDay, getDescendantIds, getOrderedTasksForSection, TOP3_MAX } from './taskUtils'

/** The four groups of the list, top to bottom. */
export const LIST_GROUP_IDS = ['mustDo', 'highPriority', 'mediumPriority', 'lowPriority'] as const
export type ListGroupId = (typeof LIST_GROUP_IDS)[number]

/** Where a task pushed out of the Top 3 lands, and the rest of a copied day. */
export const NEW_TASK_GROUP: ListGroupId = 'highPriority'

/** How many tasks a group takes before a new task moves on to the next one. */
export const GROUP_FILL = 3

/**
 * Where a newly added task goes: the list fills three at a time, top down.
 * Tasks 1-3 are the Top 3, 4-6 High, 7-9 Medium, 10-12 Low, and every task
 * after that Low. It looks for the first group, in list order, holding fewer
 * than three roots (done ones count: they hold their place; subtasks and old
 * sections do not), so a group emptied by a drag is filled again first.
 * Moving a task afterwards is the person's call, by drag or the menu.
 */
export function groupForNewTask(tasks: Task[]): ListGroupId {
  for (const group of LIST_GROUP_IDS) {
    if (group === 'lowPriority') break
    const roots = tasks.filter((t) => !t.parentId && t.sectionId === group).length
    if (roots < GROUP_FILL) return group
  }
  return 'lowPriority'
}

/** The group's name as people see it, on its label and in announcements. */
export const LIST_GROUP_NAMES: Record<ListGroupId, string> = {
  mustDo: 'Top 3',
  highPriority: 'High',
  mediumPriority: 'Medium',
  lowPriority: 'Low',
}

/** The empty group's line in its drop zone. */
export const EMPTY_GROUP_TEXT: Record<ListGroupId, string> = {
  mustDo: 'No Top 3 yet. Add a task and it lands here.',
  highPriority: 'Nothing high today. Drop a task here.',
  mediumPriority: 'Nothing medium today. Drop a task here.',
  lowPriority: 'Nothing low today. Drop a task here.',
}

export function isListGroup(sectionId: TaskSectionId): sectionId is ListGroupId {
  return (LIST_GROUP_IDS as readonly string[]).includes(sectionId)
}

/** A root with everything under it: the thing that moves as one. */
interface Unit {
  root: Task
  group: ListGroupId
  /** Descendant ids, any depth. */
  ids: Set<string>
}

/** The list's roots in display order: each group in turn, roots in array order. */
function unitsInDisplayOrder(tasks: Task[]): Unit[] {
  const units: Unit[] = []
  for (const group of LIST_GROUP_IDS) {
    for (const root of tasks) {
      if (root.parentId || root.sectionId !== group) continue
      units.push({ root, group, ids: getDescendantIds(tasks, root.id) })
    }
  }
  return units
}

export interface Top3RuleOptions {
  /**
   * The root the person just moved. The rule never undoes their move: a
   * vacancy is filled by anyone else first, and an overflow pushes out the
   * last *other* Top 3 task. Only when nothing else exists does it give way
   * (three tasks or fewer: all of them are the Top 3).
   */
  moved?: string
}

/**
 * The first three roots of the list are `mustDo`; no other root is.
 *
 * - The list is read in display order (Top 3, High, Medium, Low, each in its
 *   own order), never raw array order.
 * - A Top 3 past three pushes its extra tasks to the top of High, in order.
 * - A Top 3 short of three pulls the first root from High, else Medium, else
 *   Low, onto its end.
 * - A root carries its subtasks, at any depth, and they take its group.
 * - Done tasks hold their place: they occupy a slot like any other.
 * - Tasks outside the four groups (morning, night, side quest) keep their
 *   section and their relative order.
 * - Idempotent; returns `tasks` itself when nothing changes; never mutates.
 */
export function applyTop3Rule(tasks: Task[], options: Top3RuleOptions = {}): Task[] {
  const units = unitsInDisplayOrder(tasks)
  const moved = options.moved

  // Who holds the three seats: the Top 3 first (the moved one before anyone),
  // then the rest of the list in display order (the moved one after anyone).
  const tops = units.filter((u) => u.group === 'mustDo')
  const others = units.filter((u) => u.group !== 'mustDo')
  const byMovedFirst = (a: Unit, b: Unit) => Number(b.root.id === moved) - Number(a.root.id === moved)
  const candidates = [...[...tops].sort(byMovedFirst), ...[...others].sort((a, b) => -byMovedFirst(a, b))]
  const seated = new Set(candidates.slice(0, TOP3_MAX).map((u) => u.root.id))

  const top3: Unit[] = []
  const demoted: Unit[] = []
  const rest: Record<Exclude<ListGroupId, 'mustDo'>, Unit[]> = {
    highPriority: [],
    mediumPriority: [],
    lowPriority: [],
  }
  for (const u of units) {
    if (seated.has(u.root.id)) top3.push(u)
    else if (u.group === 'mustDo') demoted.push(u)
    else rest[u.group].push(u)
  }
  // Display order already puts the Top 3 first, so `top3` is the old Top 3 in
  // order followed by anyone promoted, which is the end of the Top 3.
  const layout: { group: ListGroupId; units: Unit[] }[] = [
    { group: 'mustDo', units: top3 },
    { group: 'highPriority', units: [...demoted, ...rest.highPriority] },
    { group: 'mediumPriority', units: rest.mediumPriority },
    { group: 'lowPriority', units: rest.lowPriority },
  ]

  const byId = new Map(tasks.map((t) => [t.id, t]))
  const changed = layout.some(({ group, units: us }) =>
    us.some((u) => u.root.sectionId !== group || [...u.ids].some((id) => byId.get(id)?.sectionId !== group)),
  )
  if (!changed) return tasks

  const placed = new Set<string>()
  const out: Task[] = []
  for (const { group, units: us } of layout) {
    for (const u of us) {
      // The root, then its descendants in their own array order.
      for (const t of tasks) {
        if (t.id !== u.root.id && !u.ids.has(t.id)) continue
        if (placed.has(t.id)) continue
        placed.add(t.id)
        out.push(t.sectionId === group ? t : { ...t, sectionId: group })
      }
    }
  }
  // Everything else (other sections, orphans) keeps its relative order.
  for (const t of tasks) if (!placed.has(t.id)) out.push(t)
  return out
}

/** Same tasks, same order, same groups: nothing a person could see moved. */
function sameLayout(a: Task[], b: Task[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  return a.every((t, i) => {
    const u = b[i]!
    return t.id === u.id && t.sectionId === u.sectionId && t.parentId === u.parentId
  })
}

/** Return `before` itself when `after` changed nothing, else `after`. */
function settle(before: Task[], after: Task[]): Task[] {
  return sameLayout(before, after) ? before : after
}

/**
 * Move a root, with its subtasks, to `toSectionId` so that it sits before
 * `beforeRootId` (a root of that group), or at the end of it when null.
 *
 * Out of the Top 3, the vacancy is filled before the task lands, so it cannot
 * be pulled straight back up. Into a full Top 3 at the end, it takes the
 * third seat and the old third goes to the top of High. Subtasks never move
 * here: they stay with their parent.
 */
function moveRootBefore(
  tasks: Task[],
  taskId: string,
  toSectionId: TaskSectionId,
  beforeRootId: string | null,
): Task[] {
  const task = tasks.find((t) => t.id === taskId)
  if (!task || task.parentId) return tasks
  const ids = new Set([taskId, ...getDescendantIds(tasks, taskId)])
  const unit = tasks.filter((t) => ids.has(t.id)).map((t) => (t.sectionId === toSectionId ? t : { ...t, sectionId: toSectionId }))
  let rest = tasks.filter((t) => !ids.has(t.id))
  if (task.sectionId === 'mustDo' && toSectionId !== 'mustDo') rest = applyTop3Rule(rest)

  // The anchor may have been promoted out of the group just now: it was at
  // the top, so the top is where the task goes.
  const groupRoots = rest.filter((t) => !t.parentId && t.sectionId === toSectionId)
  let at: number
  if (beforeRootId == null) {
    at = rest.length
  } else if (groupRoots.some((t) => t.id === beforeRootId)) {
    at = rest.findIndex((t) => t.id === beforeRootId)
  } else {
    at = groupRoots.length > 0 ? rest.findIndex((t) => t.id === groupRoots[0]!.id) : rest.length
  }
  const next = [...rest.slice(0, at), ...unit, ...rest.slice(at)]
  if (next.length !== tasks.length) return tasks
  return settle(tasks, applyTop3Rule(next, { moved: taskId }))
}

/** The root at or after `index` in the group's ordered list, skipping `skipId`. */
function rootAtIndex(ordered: Task[], index: number, skipId: string): string | null {
  for (let i = Math.max(0, index); i < ordered.length; i++) {
    const t = ordered[i]!
    if (!t.parentId && t.id !== skipId) return t.id
  }
  return null
}

/**
 * Drop a root at `insertIndex` of `toSectionId`'s ordered list (subtasks
 * included), as a drag reports it. Works within a group and across groups;
 * dropping into a full Top 3 pushes its third task to the top of High.
 */
export function dropRoot(tasks: Task[], taskId: string, toSectionId: TaskSectionId, insertIndex: number): Task[] {
  if (isHeldInTop3(tasks, taskId, toSectionId)) return tasks
  const ordered = getOrderedTasksForSection(tasks.filter((t) => t.sectionId === toSectionId))
  // A drop below the last row of a full Top 3 still means "into the Top 3":
  // take the third seat, as the Priority menu does.
  const intoFullTop3End =
    toSectionId === 'mustDo' &&
    tasks.find((t) => t.id === taskId)?.sectionId !== 'mustDo' &&
    rootAtIndex(ordered, insertIndex, taskId) == null
  if (intoFullTop3End) return moveToPriority(tasks, taskId, 'mustDo')
  return moveRootBefore(tasks, taskId, toSectionId, rootAtIndex(ordered, insertIndex, taskId))
}

/**
 * The Priority menu: move a root to the top of High, Medium or Low, or into
 * the Top 3. Into a full Top 3 it takes the third seat, and the old third goes
 * to the top of High (`priorityCaption` names it beforehand).
 */
export function moveToPriority(tasks: Task[], taskId: string, group: ListGroupId): Task[] {
  const task = tasks.find((t) => t.id === taskId)
  if (!task || task.parentId || task.sectionId === group) return tasks
  if (isHeldInTop3(tasks, taskId, group)) return tasks
  const groupRoots = tasks.filter((t) => !t.parentId && t.sectionId === group && t.id !== taskId)
  if (group === 'mustDo') {
    const third = groupRoots[TOP3_MAX - 1]
    return moveRootBefore(tasks, taskId, group, third ? third.id : null)
  }
  return moveRootBefore(tasks, taskId, group, groupRoots[0]?.id ?? null)
}

/** Roots in the four groups of Today's list. */
function listRootCount(tasks: Task[]): number {
  return tasks.filter((t) => !t.parentId && isListGroup(t.sectionId)).length
}

/** Said when a Top 3 task is sent elsewhere but stays, because the list is that short. */
export const HELD_IN_TOP3_NOTICE = 'Still in the Top 3. With three tasks or fewer, every task is in the Top 3.'

/**
 * True when sending a Top 3 task to another group cannot work: the list holds
 * three roots or fewer, so every one of them is the Top 3. The move is a
 * no-op, and the person is told why rather than left guessing.
 */
export function isHeldInTop3(tasks: Task[], taskId: string, group: TaskSectionId): boolean {
  const task = tasks.find((t) => t.id === taskId)
  if (!task || task.parentId || task.sectionId !== 'mustDo') return false
  if (!isListGroup(group) || group === 'mustDo') return false
  return listRootCount(tasks) <= TOP3_MAX
}

/**
 * The Top 3 tasks that choosing Top 3 for `taskId` would push down to High,
 * by title, in order. Worked out by making the move, so it is true even for a
 * Top 3 that holds more than three (an older or synced day).
 */
export function top3PushedTitles(tasks: Task[], taskId: string): string[] {
  const task = tasks.find((t) => t.id === taskId)
  if (!task || task.parentId || task.sectionId === 'mustDo') return []
  const after = moveToPriority(tasks, taskId, 'mustDo')
  const stillTop = new Set(after.filter((t) => !t.parentId && t.sectionId === 'mustDo').map((t) => t.id))
  return tasks.filter((t) => !t.parentId && t.sectionId === 'mustDo' && !stillTop.has(t.id)).map((t) => t.title)
}

/**
 * The one line under a row's Priority choice, or null:
 * - in a list of three or fewer, a Top 3 task cannot leave, and this says so;
 * - otherwise, choosing Top 3 names the task it would push down (or counts
 *   them, when it would push more than one).
 */
export function priorityCaption(tasks: Task[], taskId: string): string | null {
  const task = tasks.find((t) => t.id === taskId)
  if (!task || task.parentId) return null
  if (task.sectionId === 'mustDo') {
    return listRootCount(tasks) <= TOP3_MAX ? 'With three tasks or fewer, every task is in the Top 3.' : null
  }
  const pushed = top3PushedTitles(tasks, taskId)
  if (pushed.length === 0) return null
  if (pushed.length === 1) return `Top 3 moves “${pushed[0]}” down to the top of High.`
  return `Top 3 moves ${pushed.length} tasks down to the top of High.`
}

/**
 * A subtask made a task of its own. It keeps its place and its group, but it
 * never takes a seat from a task already in the Top 3: in a full Top 3 it goes
 * to the top of High instead. With a free seat, display order decides.
 */
export function detachSubtask(tasks: Task[], subtaskId: string): Task[] {
  const sub = tasks.find((t) => t.id === subtaskId)
  if (!sub || !sub.parentId) return tasks
  const detached = tasks.map((t) => (t.id === subtaskId ? { ...t, parentId: undefined } : t))
  const othersInTop3 = detached.filter((t) => !t.parentId && t.sectionId === 'mustDo' && t.id !== subtaskId).length
  if (sub.sectionId === 'mustDo' && othersInTop3 >= TOP3_MAX) {
    return moveToPriority(detached, subtaskId, 'highPriority')
  }
  return applyTop3Rule(detached)
}

/**
 * A new task added above or below a row ("Add above" / "Add below"), in that
 * row's group. In the Top 3 it stays where it was put, and a full Top 3 moves
 * its last other task to the top of High.
 */
export function insertBeside(tasks: Task[], newTask: Task, anchorId: string, where: 'above' | 'below'): Task[] {
  const idx = tasks.findIndex((t) => t.id === anchorId)
  if (idx < 0) return tasks
  const at = where === 'above' ? idx : idx + 1
  const next = [...tasks.slice(0, at), newTask, ...tasks.slice(at)]
  return applyTop3Rule(next, newTask.sectionId === 'mustDo' ? { moved: newTask.id } : {})
}

/**
 * Move a root one step up or down among its group's roots (Move up / down,
 * Alt+Arrow). Never crosses into another group.
 */
export function moveWithinGroup(tasks: Task[], taskId: string, direction: 'up' | 'down'): Task[] {
  const task = tasks.find((t) => t.id === taskId)
  if (!task || task.parentId) return tasks
  const roots = tasks.filter((t) => !t.parentId && t.sectionId === task.sectionId)
  const i = roots.findIndex((t) => t.id === taskId)
  if (direction === 'up') {
    if (i <= 0) return tasks
    return moveRootBefore(tasks, taskId, task.sectionId, roots[i - 1]!.id)
  }
  if (i < 0 || i >= roots.length - 1) return tasks
  return moveRootBefore(tasks, taskId, task.sectionId, roots[i + 2]?.id ?? null)
}

/** Where a root sits in its group: 1-based position and the group's size. */
export function positionInGroup(tasks: Task[], taskId: string): { index: number; count: number } | null {
  const task = tasks.find((t) => t.id === taskId)
  if (!task || task.parentId) return null
  const roots = tasks.filter((t) => !t.parentId && t.sectionId === task.sectionId)
  return { index: roots.findIndex((t) => t.id === taskId) + 1, count: roots.length }
}

/**
 * What a fill from `sourceTasks` would add to a day holding `targetTasks`:
 * the source tasks to copy, in order, each already moved to the section its
 * copy lands in (not yet cloned). Empty when nothing is new, which is how the
 * planner knows not to offer the fill at all.
 *
 * - The source's Top 3 roots go into today's Top 3 while seats remain; any
 *   left over go to `listSectionId`.
 * - The source's other roots keep their section. Side quests stay personal.
 * - A root already on the target day is skipped with its subtasks: the same
 *   title anywhere in the list (Top 3, High, Medium, Low), or in the same
 *   other section.
 * - Subtasks follow their copied root.
 */
export function planCopyFromDay(
  sourceTasks: Task[],
  targetTasks: Task[],
  listSectionId: TaskSectionId = NEW_TASK_GROUP,
): Task[] {
  // The list's groups shift under the Top 3 rule, so a title anywhere in the
  // list is already there; the other sections are judged on their own.
  const keyOf = (sectionId: TaskSectionId, title: string) =>
    `${isListGroup(sectionId) ? 'list' : sectionId}:${title.trim().toLowerCase()}`
  const existingKeys = new Set(targetTasks.filter((t) => !t.parentId).map((t) => keyOf(t.sectionId, t.title)))
  let top3Slots = Math.max(0, TOP3_MAX - targetTasks.filter((t) => t.sectionId === 'mustDo' && !t.parentId).length)
  /** Source root id → the section its copy lands in. */
  const landing = new Map<string, TaskSectionId>()
  for (const root of sourceTasks.filter((t) => !t.parentId && t.sectionId !== 'sideQuest')) {
    let section = root.sectionId
    if (section === 'mustDo') {
      if (existingKeys.has(keyOf('mustDo', root.title))) continue
      if (top3Slots > 0) top3Slots -= 1
      else section = listSectionId
    }
    const key = keyOf(section, root.title)
    if (existingKeys.has(key)) continue
    existingKeys.add(key)
    landing.set(root.id, section)
  }
  if (landing.size === 0) return []
  // Roots in source order, each followed by its own subtasks.
  const sourceToCopy = getOrderedTasksForSection(
    sourceTasks.filter((t) => landing.has(t.id) || (t.parentId != null && landing.has(t.parentId))),
  )
  const sectionOf = (t: Task) => landing.get(t.id) ?? landing.get(t.parentId ?? '') ?? t.sectionId
  return sourceToCopy.map((t) => ({ ...t, sectionId: sectionOf(t) }))
}

/**
 * "Fill from yesterday": the target day's tasks with the copies added, unticked,
 * with their lengths but no time and no logged minutes, and the Top 3 rule
 * applied. Returns `targetTasks` itself when there is nothing new. No
 * DeepWorkSession is ever created or moved: worked minutes stay where they
 * were worked.
 */
export function copyFromDay(
  sourceTasks: Task[],
  targetTasks: Task[],
  targetDate: string,
  listSectionId: TaskSectionId = NEW_TASK_GROUP,
): Task[] {
  const relocated = planCopyFromDay(sourceTasks, targetTasks, listSectionId)
  if (relocated.length === 0) return targetTasks
  const copies = cloneTasksForDay(relocated, targetDate, { resetSchedule: true })
  return applyTop3Rule([...targetTasks, ...copies])
}

/** A row's Priority control (⋮ menu, phone sheet): Top 3, High, Medium or Low. */
export interface PriorityChoice {
  /** The group the task is in; null outside Today's list (an older day's morning list). */
  current: ListGroupId | null
  onChange: (group: ListGroupId) => void
  /** The line under the choice (`priorityCaption`), or null. */
  caption: string | null
}

/** What the drop line says when a drop would change the task's priority. */
export function dropLabelFor(group: TaskSectionId): string | undefined {
  if (!isListGroup(group)) return undefined
  return group === 'mustDo' ? 'Drop into the Top 3' : `Drop to make it ${LIST_GROUP_NAMES[group]}`
}

/** True when the day's list holds no root at all, in any of the four groups. */
export function isListEmpty(tasks: Task[]): boolean {
  return !tasks.some((t) => !t.parentId && isListGroup(t.sectionId))
}

/** Open timed work left in a group, in minutes (subtasks included). */
export function openMinutesIn(tasks: Task[]): number {
  return tasks.filter((t) => !t.isDone && t.durationMinutes).reduce((sum, t) => sum + (t.durationMinutes ?? 0), 0)
}
