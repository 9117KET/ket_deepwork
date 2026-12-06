/**
 * components/journal/OutboxRow.tsx
 *
 * A recording still on this device. Waiting: it uploads by itself, and the
 * row says why it has not yet (the server's sentence, or no connection).
 * Refused (the server can never accept it): "Couldn't be saved", the reason,
 * and the two things that are left to do with it, keep the file or remove it.
 * Removing asks once, because the device copy is the only one.
 */

import { useState } from 'react'
import { ActionSheet } from '../ui/Sheet'
import { TextButton } from '../ui/TextButton'
import { ErrorLine } from '../ui/Notices'
import { journalMode } from '../../domain/journalModes'
import { formatDuration, formatTimeOfDay } from '../../domain/journalDays'
import type { Outbox, OutboxItem } from '../../storage/journalOutbox'

interface OutboxRowProps {
  item: OutboxItem
  outbox: Outbox
  onSendNow: () => void
}

function extensionFor(mimeType: string): string {
  if (mimeType.startsWith('audio/mp4')) return 'm4a'
  if (mimeType.startsWith('audio/webm')) return 'webm'
  return 'audio'
}

export function OutboxRow({ item, outbox, onSendNow }: OutboxRowProps) {
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refused = item.state === 'refused'
  const mode = journalMode(item.mode)

  const saveFile = async () => {
    setError(null)
    try {
      const blob = await outbox.readBlob(item.clientId)
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `deepblock-journal-${item.date}-${formatTimeOfDay(item.recordedAt).replace(':', '')}.${extensionFor(item.mimeType)}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch {
      setError("The file couldn't be read from this device.")
    }
  }

  return (
    <li className="rounded-xl border border-share-outlineVariant/60 px-4 py-3">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-caption text-share-onSurfaceVariant">
        <span className="font-semibold tabular-nums text-share-onSurface">{formatTimeOfDay(item.recordedAt)}</span>
        <span>{mode.label}</span>
        <span className="tabular-nums">{formatDuration(item.durationSec)}</span>
        {item.cutShort && <span className="text-share-tertiary">Cut short</span>}
      </p>
      {refused ? (
        <>
          <p className="mt-1.5 text-body font-semibold text-share-onBg">Couldn&rsquo;t be saved</p>
          {item.lastError && <ErrorLine message={item.lastError} className="mt-1" />}
          <div className="mt-1 flex flex-wrap gap-1">
            <TextButton onClick={() => void saveFile()}>Save audio file</TextButton>
            <TextButton tone="danger" onClick={() => setConfirmRemove(true)}>
              Remove
            </TextButton>
          </div>
        </>
      ) : (
        <>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2">
            <p className="text-body text-share-onSurfaceVariant">Waiting to upload</p>
            <TextButton tone="quiet" onClick={onSendNow}>
              Send now
            </TextButton>
          </div>
          {item.lastError && <ErrorLine message={item.lastError} className="mt-1" />}
        </>
      )}
      {error && <ErrorLine message={error} className="mt-1" />}
      {confirmRemove && (
        <ActionSheet
          onClose={() => setConfirmRemove(false)}
          title="Remove this recording"
          message="It is deleted from this device, and this is the only copy. Save the audio file first if you want to keep it."
          actionLabel="Remove recording"
          onAction={() => {
            setError(null)
            outbox
              .remove(item.clientId)
              .catch(() => setError("The recording couldn't be removed from this device. Try again."))
              .finally(() => setConfirmRemove(false))
          }}
        />
      )}
    </li>
  )
}
