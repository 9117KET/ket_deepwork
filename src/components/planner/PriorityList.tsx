/**
 * components/planner/PriorityList.tsx
 *
 * Today's one list: a heading, four groups under thin labels (Top 3, High,
 * Medium, Low; all four always shown, even empty) and one add field at the
 * end. A new task joins High, and the Top 3 rule (domain/priorityList.ts)
 * moves it up while the Top 3 has a free seat, so the first three tasks of an
 * empty day become the Top 3.
 *
 * Each group is a `SectionColumn` in its `group` variant, rendered by the
 * planner (which owns every handler); this component only lays them out.
 */

import type { ReactNode } from 'react'
import { AddTaskInput, type AddTaskOptions } from './AddTaskInput'
import { LIST_GROUP_IDS, type ListGroupId } from '../../domain/priorityList'

interface PriorityListProps {
  /** One group, rendered by the planner with its handlers. */
  renderGroup: (group: ListGroupId) => ReactNode
  /** Add a task to High. */
  onAdd: (title: string, options?: AddTaskOptions) => void
  /** Shown between the groups and the add field (the fill-from-yesterday offer). */
  beforeAdd?: ReactNode
}

export function PriorityList({ renderGroup, onAdd, beforeAdd }: PriorityListProps) {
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
        <AddTaskInput placeholder="Add a task (goes to High)" onAdd={onAdd} />
      </div>
    </section>
  )
}
