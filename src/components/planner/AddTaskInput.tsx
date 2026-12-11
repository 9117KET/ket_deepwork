/**
 * components/planner/AddTaskInput.tsx
 *
 * The add field under a list: 48px tall, so it is a thumb-sized target, and
 * 16px text on phones, so focusing it never zooms iOS.
 *
 * It has a visible Add button. Without one the keyboard's return key was the
 * only way in, and a field with no button reads as a search box: on a phone
 * someone can type a task and find no way to enter it. The button is always
 * there, dimmed until there is text; return still works, and the key is labelled "done".
 *
 * A length can be given before the task goes in, two ways:
 *  - the "Time" chip beside the field, the same popover every desktop row
 *    has (`DurationChip`); after a choice focus returns to the field, so
 *    Enter adds the task;
 *  - typed at the end ("Write report 2h"), split off by
 *    `extractTrailingDuration` in domain/durations.ts. A typed length wins
 *    over the chip, because it is what the field shows (`newTaskFrom`).
 * After a task is added the chip goes back to "Time" for the next one; the
 * task's own row keeps its length, changeable any time.
 */

import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { newTaskFrom, type AddTaskOptions } from '../../domain/newTask'
import { DurationChip } from './DurationChip'

export type { AddTaskOptions }

interface AddTaskInputProps {
  placeholder?: string
  onAdd: (title: string, options?: AddTaskOptions) => void
}

export function AddTaskInput({ placeholder, onAdd }: AddTaskInputProps) {
  const [value, setValue] = useState('')
  const [minutes, setMinutes] = useState<number | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)
  const trimmed = value.trim()

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    const task = newTaskFrom(value, minutes)
    if (!task) return
    if (task.options) onAdd(task.title, task.options)
    else onAdd(task.title)
    setValue('')
    setMinutes(undefined)
  }

  const label = placeholder ?? 'Add task'

  return (
    <form onSubmit={handleSubmit} className="mt-2 flex items-stretch gap-2">
      <input
        ref={inputRef}
        type="text"
        name="new-task"
        autoComplete="off"
        enterKeyHint="done"
        aria-label={label}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={label}
        className="min-h-12 min-w-0 flex-1 rounded-xl border border-share-outlineVariant/40 bg-share-surfaceContainer px-3 py-1.5 text-base sm:text-sm text-share-onBg placeholder:text-share-onSurfaceDim focus:border-share-primary focus:outline-none focus:ring-1 focus:ring-share-primary"
      />
      <DurationChip
        value={minutes}
        onChange={setMinutes}
        label="Length of the new task"
        size="field"
        returnFocusTo={inputRef}
      />
      <button
        type="submit"
        aria-label="Add task"
        disabled={!trimmed}
        className="min-h-12 shrink-0 rounded-xl bg-share-primary px-4 text-sm font-bold text-share-onPrimary transition-colors hover:bg-share-primaryContainer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-share-onBg disabled:bg-share-surfaceContainerHigh disabled:text-share-onSurfaceDim"
      >
        Add
      </button>
    </form>
  )
}
