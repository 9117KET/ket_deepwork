/**
 * components/journal/JournalEntryCard.tsx
 *
 * One entry: when, which mode, how long, and its words. The words are
 * rendered as React text, never as HTML, with their line breaks kept by CSS.
 *
 * The status says what is happening in plain words: "Transcribing…" fills in
 * by itself from the live list; past ten minutes it offers Try again, as
 * "Couldn't transcribe" and both held reasons do. Edit turns the text into a
 * textarea; Delete asks once, in an ActionSheet, and is final.
 */

import { useState } from 'react'
import { ActionSheet } from '../ui/Sheet'
import { TextButton } from '../ui/TextButton'
import { ErrorLine } from '../ui/Notices'
import { journalMode } from '../../domain/journalModes'
import { formatDuration, formatTimeOfDay } from '../../domain/journalDays'
import { MAX_TEXT_CHARS } from '../../domain/journalRecorder'
import { entryStatusLine } from '../../domain/journalStatus'
import {
  journalErrorMessage,
  removeEntry,
  retryTranscription,
  updateEntryText,
  type JournalEntryView,
} from '../../services/journalService'

interface JournalEntryCardProps {
  entry: JournalEntryView
  now: number
}

export function JournalEntryCard({ entry, now }: JournalEntryCardProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(entry.text)
  const [busy, setBusy] = useState<null | 'save' | 'retry' | 'delete'>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const mode = journalMode(entry.mode)
  const status = entryStatusLine(entry, now)

  const save = async () => {
    const text = draft.trim()
    if (!text) {
      setError('Write something first, or delete the entry.')
      return
    }
    setBusy('save')
    setError(null)
    try {
      await updateEntryText(entry._id, text)
      setEditing(false)
    } catch (e) {
      setError(journalErrorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const retry = async () => {
    setBusy('retry')
    setError(null)
    try {
      await retryTranscription(entry._id)
    } catch (e) {
      setError(journalErrorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    setBusy('delete')
    setDeleteError(null)
    try {
      await removeEntry(entry._id)
      setConfirmDelete(false)
    } catch (e) {
      setDeleteError(journalErrorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <article className="rounded-xl bg-share-surfaceContainerLow px-4 py-3" aria-label={`${mode.label} at ${formatTimeOfDay(entry.recordedAt)}`}>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-caption text-share-onSurfaceVariant">
        <span className="font-semibold tabular-nums text-share-onSurface">{formatTimeOfDay(entry.recordedAt)}</span>
        <span>{mode.label}</span>
        {entry.source === 'voice' && entry.durationSec !== undefined && <span className="tabular-nums">{formatDuration(entry.durationSec)}</span>}
        {entry.source === 'typed' && <span>Written</span>}
        {entry.cutShort && <span className="text-share-tertiary">Cut short</span>}
      </p>

      {editing ? (
        <div className="mt-2">
          <label htmlFor={`entry-${entry._id}`} className="sr-only">
            Entry text
          </label>
          <textarea
            id={`entry-${entry._id}`}
            name="entry-text"
            autoComplete="off"
            value={draft}
            maxLength={MAX_TEXT_CHARS}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.min(14, Math.max(4, draft.split('\n').length + 1))}
            className="w-full rounded-lg border border-share-outlineStrong bg-share-surfaceContainer px-3 py-2 text-base text-share-onBg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-share-onBg sm:text-sm"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <TextButton onClick={() => void save()} disabled={busy === 'save'}>
              {busy === 'save' ? 'Saving…' : 'Save'}
            </TextButton>
            <TextButton
              tone="quiet"
              onClick={() => {
                setEditing(false)
                setDraft(entry.text)
                setError(null)
              }}
            >
              Cancel
            </TextButton>
          </div>
        </div>
      ) : (
        <>
          {entry.status === 'ready' && <p className="mt-1.5 whitespace-pre-wrap break-words text-body text-share-onBg">{entry.text}</p>}
          {status && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2">
              <p className="text-body text-share-onSurfaceVariant">{status.text}</p>
              {status.retry && (
                <TextButton onClick={() => void retry()} disabled={busy === 'retry'}>
                  {busy === 'retry' ? 'Trying again…' : 'Try again'}
                </TextButton>
              )}
            </div>
          )}
          <div className="mt-1 flex flex-wrap justify-end gap-1">
            {entry.status === 'ready' && (
              <TextButton
                tone="quiet"
                onClick={() => {
                  setDraft(entry.text)
                  setEditing(true)
                }}
              >
                Edit
              </TextButton>
            )}
            <TextButton tone="quiet" onClick={() => setConfirmDelete(true)}>
              Delete
            </TextButton>
          </div>
        </>
      )}

      {error && <ErrorLine message={error} className="mt-2" />}

      {confirmDelete && (
        <ActionSheet
          onClose={() => {
            setConfirmDelete(false)
            setDeleteError(null)
          }}
          title="Delete this entry"
          message="Its text and any audio still stored are deleted for good. This can't be undone."
          actionLabel="Delete entry"
          onAction={() => void remove()}
          pending={busy === 'delete'}
          error={deleteError}
        />
      )}
    </article>
  )
}
