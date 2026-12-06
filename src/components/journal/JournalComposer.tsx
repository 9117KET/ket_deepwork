/**
 * components/journal/JournalComposer.tsx
 *
 * Typing an entry: the same five modes and prompts, a textarea, Save. The
 * client id is made once per opening, so a second tap on Save, or a retry
 * after a dropped connection, can never make a second entry.
 */

import { useRef, useState } from 'react'
import { ActionSheet, Sheet } from '../ui/Sheet'
import { ErrorLine } from '../ui/Notices'
import { ModePicker, ModePrompts } from './ModePicker'
import { DEFAULT_JOURNAL_MODE, type JournalMode } from '../../domain/journalModes'
import { localIsoDay } from '../../domain/journalDays'
import { MAX_TEXT_CHARS } from '../../domain/journalRecorder'
import { createTypedEntry, journalErrorMessage, newClientId } from '../../services/journalService'

interface JournalComposerProps {
  onClose: () => void
}

export function JournalComposer({ onClose }: JournalComposerProps) {
  const [mode, setMode] = useState<JournalMode>(DEFAULT_JOURNAL_MODE)
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [clientId] = useState(newClientId)
  const textRef = useRef<HTMLTextAreaElement>(null)

  const save = async () => {
    const body = text.trim()
    if (!body) {
      setError('Write something first.')
      textRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    try {
      const recordedAt = Date.now()
      await createTypedEntry({ clientId, text: body, mode, date: localIsoDay(recordedAt), recordedAt })
      onClose()
    } catch (e) {
      setError(journalErrorMessage(e))
    } finally {
      setPending(false)
    }
  }

  // Closing with words typed asks first. The question replaces the sheet (one
  // sheet at a time); the words stay, so going back finds them as they were.
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const requestClose = () => {
    if (pending) return
    if (text.trim()) setConfirmDiscard(true)
    else onClose()
  }

  if (confirmDiscard) {
    return (
      <ActionSheet
        onClose={() => setConfirmDiscard(false)}
        title="Discard this entry"
        message="What you wrote isn’t saved yet. Cancel goes back to it; discarding it can’t be undone."
        actionLabel="Discard entry"
        onAction={onClose}
      />
    )
  }

  return (
    <Sheet
      onClose={requestClose}
      title="Write an entry"
      initialFocus={textRef}
      scrollable
      action={{ label: 'Save entry', pendingLabel: 'Saving…', onClick: () => void save(), pending }}
    >
      <div className="mt-3">
        <ModePicker value={mode} onChange={setMode} />
        <ModePrompts mode={mode} />
        <label htmlFor="journal-composer-text" className="mt-4 block text-caption font-semibold text-share-onSurfaceVariant">
          Your entry
        </label>
        <textarea
          id="journal-composer-text"
          ref={textRef}
          name="journal-entry"
          autoComplete="off"
          value={text}
          maxLength={MAX_TEXT_CHARS}
          onChange={(e) => setText(e.target.value)}
          rows={7}
          className="mt-1 w-full rounded-lg border border-share-outlineStrong bg-share-surfaceContainer px-3 py-2 text-base text-share-onBg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-share-onBg sm:text-sm"
        />
        {error && <ErrorLine message={error} className="mt-2" />}
      </div>
    </Sheet>
  )
}
