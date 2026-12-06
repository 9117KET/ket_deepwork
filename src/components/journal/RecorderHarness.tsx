/**
 * components/journal/RecorderHarness.tsx
 *
 * DEV ONLY, mounted at `/dev/recorder` only when `import.meta.env.DEV`, and
 * absent from a production build. It opens `RecordSheet` with no server, so
 * Playwright can drive the recorder with Chromium's fake microphone as a
 * guest (e2e/journal-recorder.spec.ts). The outbox's metadata (never its
 * audio) is printed below so the test can read it.
 *
 * - `?left=0` sets the seconds left today.
 * - `?store=idb` uses the real IndexedDB outbox (its own database name, so
 *   nothing of the app's is touched), runs recovery on load (with Web Locks)
 *   and prints what it did, and offers "Read back" for the stored size.
 * - `?store=none` gives the sheet no outbox, as a browser without IndexedDB.
 */

import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RecordSheet } from './RecordSheet'
import {
  createIndexedDbOutbox,
  createMemoryOutbox,
  heldLiveIds,
  recoverInterrupted,
  type Outbox,
  type OutboxItem,
} from '../../storage/journalOutbox'

const HARNESS_USER = 'harness'
const HARNESS_DB = 'deepblock_journal_outbox_harness'

export default function RecorderHarness() {
  const [params] = useSearchParams()
  const store = params.get('store')
  const outbox = useMemo<Outbox | null>(() => {
    if (store === 'none') return null
    if (store === 'idb') return createIndexedDbOutbox(indexedDB, Date.now, HARNESS_DB)
    return createMemoryOutbox()
  }, [store])
  const [open, setOpen] = useState(true)
  const [items, setItems] = useState<OutboxItem[]>([])
  const [note, setNote] = useState('')
  const [recovery, setRecovery] = useState('')
  const [readBack, setReadBack] = useState('')
  const left = Number(params.get('left') ?? 1800)

  useEffect(() => {
    if (!outbox) return
    let alive = true
    const load = () => {
      void outbox.list(HARNESS_USER).then((list) => {
        if (alive) setItems(list)
      })
    }
    load()
    const off = outbox.subscribe(load)
    if (store === 'idb') {
      void (async () => {
        const result = await recoverInterrupted(outbox, HARNESS_USER, Date.now(), () => heldLiveIds())
        if (alive) setRecovery(JSON.stringify(result))
        load()
      })()
    }
    return () => {
      alive = false
      off()
    }
  }, [outbox, store])

  const doReadBack = async () => {
    if (!outbox) return
    const sizes = await Promise.all(items.map(async (i) => (await outbox.readBlob(i.clientId))?.size ?? -1))
    setReadBack(JSON.stringify(sizes))
  }

  return (
    <div className="min-h-dvh bg-share-bg p-6 font-shareSans text-share-onBg">
      <h1 className="text-section">Recorder harness (dev only)</h1>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => setOpen(true)} className="touch-target rounded-lg border border-share-outlineStrong px-4">
          Open recorder
        </button>
        <button type="button" onClick={() => void doReadBack()} className="touch-target rounded-lg border border-share-outlineStrong px-4">
          Read back
        </button>
      </div>
      <p data-testid="harness-note" className="mt-3 text-sm">
        {note}
      </p>
      <pre data-testid="recovery" className="mt-3 whitespace-pre-wrap break-all text-xs">
        {recovery}
      </pre>
      <pre data-testid="read-back" className="mt-3 whitespace-pre-wrap break-all text-xs">
        {readBack}
      </pre>
      <pre data-testid="outbox-dump" className="mt-3 whitespace-pre-wrap break-all text-xs">
        {JSON.stringify(items)}
      </pre>
      {open && (
        <RecordSheet
          outbox={outbox}
          userId={HARNESS_USER}
          secondsLeftToday={Number.isFinite(left) ? left : 1800}
          onClose={() => setOpen(false)}
          onWriteInstead={() => {
            setOpen(false)
            setNote('Write instead chosen')
          }}
          onOpenJournal={() => {
            setOpen(false)
            setNote('Open journal chosen')
          }}
        />
      )}
    </div>
  )
}
