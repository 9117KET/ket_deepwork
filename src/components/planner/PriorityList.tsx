/**
 * components/planner/PriorityList.tsx
 *
 * Today's one list: a heading, four groups under thin labels (Top 3, High,
 * Medium, Low; all four always shown, even empty) and one add field at the
 * end. The list fills three at a time (`groupForNewTask`): tasks 1-3 are the
 * Top 3, 4-6 High, 7-9 Medium, then Low; the add field names where the next
 * task will go.
 *
 * Each group is a `SectionColumn` in its `group` variant, rendered by the
 * planner (which owns every handler); this component only lays them out.
 */

import type { ReactNode } from 'react'
import { AddTaskInput, type AddTaskOptions } from './AddTaskInput'
import { LIST_GROUP_IDS, LIST_GROUP_NAMES, type ListGroupId } from '../../domain/priorityList'

interface PriorityListProps {
  /** One group, rendered by the planner with its handlers. */
  renderGroup: (group: ListGroupId) => ReactNode
  /** Add a task; it goes to `nextGroup`. */
  onAdd: (title: string, options?: AddTaskOptions) => void
  /** Where the next added task will go, named in the add field. */
  nextGroup: ListGroupId
  /** Shown between the groups and the add field (the fill-from-yesterday offer). */
  beforeAdd?: ReactNode
}

export function PriorityList({ renderGroup, onAdd, nextGroup, beforeAdd }: PriorityListProps) {
  return (
    <section
      aria-labelledby="todays-list-heading"
      data-tour="tasks-section"
      className="rounded-2xl border border-share-outlineVariant/25 bg-share-surfaceContainerLow p-3 sm:p-4"
    >
      <h2 id="todays-list-heading" className="text-[15px] font-semibold text-share-onBg">
        Today&apos;s list
      </h2>
      {LIST_GROUP_IDS.map((group) => (
        <div key={group}>{renderGroup(group)}</div>
      ))}
      {beforeAdd}
      <div className="mt-3">
        <AddTaskInput placeholder={`Add a task (goes to ${LIST_GROUP_NAMES[nextGroup]})`} onAdd={onAdd} />
      </div>
    </section>
  )
}
