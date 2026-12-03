/**
 * components/planner/TaskTitleSheet.tsx
 *
 * Asks for the title of a task added from a row's menu: "Add task above",
 * "Add task below", "Add subtask".
 *
 * It replaced `window.prompt`. A browser prompt cannot be relied on from a
 * phone: an in-app browser or a home-screen app may show nothing and return
 * null, which reads exactly like Cancel, so the tap did nothing and said
 * nothing. This is the app's own sheet: a field, Cancel and one verb.
 *
 * Cancel, Escape, the scrim and an empty title all add nothing.
 */

import { useRef, useState, type FormEvent } from 'react'
import { Sheet, sheetPrimaryButton, sheetQuietButton } from '../ui/Sheet'

interface TaskTitleSheetProps {
  /** "New task" or "New subtask". */
  title: string
  /** Where it goes, e.g. "Above “Call the bank”". */
  description: string
  onSubmit: (title: string) => void
  onClose: () => void
}

export function TaskTitleSheet({ title, description, onSubmit, onClose }: TaskTitleSheetProps) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const trimmed = value.trim()

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!trimmed) return
    onSubmit(trimmed)
    onClose()
  }

  return (
    <Sheet
      onClose={onClose}
      title={title}
      description={description}
      initialFocus={inputRef}
      footer={null}
    >
      <form onSubmit={handleSubmit} className="mt-3">
        <label className="sr-only" htmlFor="task-title-sheet-input">
          Title
        </label>
        <input
          id="task-title-sheet-input"
          ref={inputRef}
          type="text"
          name="title"
          autoComplete="off"
          enterKeyHint="done"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="What needs doing…"
          className="min-h-12 w-full rounded-xl border border-share-outlineVariant/40 bg-share-surfaceContainer px-3 py-1.5 text-base text-share-onBg placeholder:text-share-onSurfaceDim focus:border-share-primary focus:outline-none focus:ring-1 focus:ring-share-primary sm:text-sm"
        />
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onClose} className={sheetQuietButton}>
            Cancel
          </button>
          <button type="submit" disabled={!trimmed} className={sheetPrimaryButton}>
            Add
          </button>
        </div>
      </form>
    </Sheet>
  )
}
