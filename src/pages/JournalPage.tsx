/**
 * pages/JournalPage.tsx
 *
 * `/journal`: a private journal, read by day. Lazy-loaded from App.tsx.
 *
 * Three doors: a guest gets the sign-in form (the challenge routes' frame);
 * a signed-in account the journal is not open to gets one calm sentence and
 * nothing else, and no journal function but `access` is called for it; an
 * account it is open to gets the page. Recordings still on this device come
 * first, then entries grouped by the day they were recorded on.
 *
 * Export pages through every entry with the same `list` query (never one big
 * read) and downloads them as one Markdown file.
 */

import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ChallengeChrome, ChallengeSkeleton } from '../components/challenge/ChallengeChrome'
import { JournalEntryCard } from '../components/journal/JournalEntryCard'
import { OutboxRow } from '../components/journal/OutboxRow'
import { JournalComposer } from '../components/journal/JournalComposer'
import { RecordSheet } from '../components/journal/RecordSheet'
import { TextButton } from '../components/ui/TextButton'
import { ErrorLine } from '../components/ui/Notices'
import { sheetPrimaryButton, sheetQuietButton } from '../components/ui/Sheet'
import {
  runJournalUpload,
  useJournalAccess,
  useJournalEntries,
  useJournalUploader,
  useOutboxItems,
  type JournalAccessState,
} from '../hooks/useJournal'
import { deviceOutbox } from '../storage/journalOutbox'
import { groupByDay, localIsoDay } from '../domain/journalDays'
import { exportFileName, journalToMarkdown } from '../domain/journalExport'
import { fetchAllEntries, journalErrorMessage } from '../services/journalService'

export function JournalPage() {
  const access = useJournalAccess()
  return (
    <ChallengeChrome signInTitle="Your journal" signInSubtitle="Sign in to keep a private journal you can speak into.">
      {access.status === 'loading' ? (
        <ChallengeSkeleton rows={3} />
      ) : !access.allowed || !access.userId ? (
        <p className="py-10 text-center text-body text-share-onSurfaceVariant">The journal isn&rsquo;t open for this account yet</p>
      ) : (
        <JournalBody access={access} userId={access.userId} />
      )}
    </ChallengeChrome>
  )
}

export default JournalPage

function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

function JournalBody({ access, userId }: { access: JournalAccessState; userId: string }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const outbox = useMemo(() => deviceOutbox(), [])
  const now = useMinuteNow()
  useJournalUploader(userId, !access.forced)
  const outboxItems = useOutboxItems(outbox, userId).filter((i) => i.state !== 'recording')
  const { results, status, loadMore } = useJournalEntries(!access.forced)
  const groups = useMemo(() => groupByDay(results, localIsoDay(now)), [results, now])

  const [recording, setRecording] = useState(false)
  const [composing, setComposing] = useState(() => params.get('write') === '1')
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  // "Write instead" on Today lands here with ?write=1: open once, then forget it.
  useEffect(() => {
    if (params.get('write') === '1') {
      const next = new URLSearchParams(params)
      next.delete('write')
      setParams(next, { replace: true })
    }
  }, [params, setParams])

  const doExport = async () => {
    setExporting(true)
    setExportError(null)
    try {
      const all = await fetchAllEntries()
      const blob = new Blob([journalToMarkdown(all)], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = exportFileName(localIsoDay(Date.now()))
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) {
      setExportError(journalErrorMessage(e))
    } finally {
      setExporting(false)
    }
  }

  const loading = status === 'LoadingFirstPage'
  const empty = !loading && results.length === 0 && outboxItems.length === 0

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Journal</h1>
        {!empty && (
          <TextButton tone="quiet" onClick={() => void doExport()} disabled={exporting || loading}>
            {exporting ? 'Exporting…' : 'Export'}
          </TextButton>
        )}
      </header>
      {exportError && <ErrorLine message={exportError} className="mt-2" />}

      {empty ? (
        <section className="mt-10 text-center">
          <h2 className="text-section text-share-onBg">Nothing here yet</h2>
          <p className="mx-auto mt-2 max-w-sm text-body text-share-onSurfaceVariant">
            Say what happened today, in your own words. It&rsquo;s turned into text and kept here, private to your account. Entries are protected by access rules, not encrypted at rest; the{' '}
            <Link to="/privacy" className="underline underline-offset-2">
              privacy page
            </Link>{' '}
            says what that means.
          </p>
          <div className="mx-auto mt-6 flex max-w-sm flex-col gap-2">
            <button type="button" onClick={() => setRecording(true)} className={`${sheetPrimaryButton} w-full`}>
              Record an entry
            </button>
            <button type="button" onClick={() => setComposing(true)} className={`${sheetQuietButton} w-full`}>
              Write an entry
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => setRecording(true)} className={sheetPrimaryButton}>
              Record an entry
            </button>
            <button type="button" onClick={() => setComposing(true)} className={sheetQuietButton}>
              Write an entry
            </button>
          </div>

          {outboxItems.length > 0 && (
            <section className="mt-6" aria-labelledby="journal-device">
              <h2 id="journal-device" className="text-section text-share-onBg">
                On this device
              </h2>
              <ul className="mt-2 space-y-2">
                {outbox &&
                  outboxItems.map((item) => (
                    <OutboxRow key={item.clientId} item={item} outbox={outbox} onSendNow={() => void runJournalUpload(userId)} />
                  ))}
              </ul>
            </section>
          )}

          {loading ? (
            <div className="mt-6">
              <ChallengeSkeleton rows={2} />
            </div>
          ) : (
            groups.map((group) => (
              <section key={group.date} className="mt-6" aria-labelledby={`journal-day-${group.date}`}>
                <h2 id={`journal-day-${group.date}`} className="text-section text-share-onBg">
                  {group.label}
                </h2>
                <div className="mt-2 space-y-2">
                  {group.entries.map((entry) => (
                    <JournalEntryCard key={entry._id} entry={entry} now={now} />
                  ))}
                </div>
              </section>
            ))
          )}

          {status === 'CanLoadMore' && (
            <div className="mt-6 flex justify-center">
              <TextButton onClick={() => loadMore(20)}>Load more</TextButton>
            </div>
          )}
          {status === 'LoadingMore' && <p className="mt-6 text-center text-caption text-share-onSurfaceVariant">Loading…</p>}
        </>
      )}

      {recording && (
        <RecordSheet
          outbox={outbox}
          userId={userId}
          secondsLeftToday={access.secondsLeftToday}
          onClose={() => setRecording(false)}
          onWriteInstead={() => {
            setRecording(false)
            setComposing(true)
          }}
          onOpenJournal={() => {
            setRecording(false)
            navigate('/journal')
          }}
        />
      )}
      {composing && <JournalComposer onClose={() => setComposing(false)} />}
    </>
  )
}
