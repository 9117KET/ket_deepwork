/**
 * components/journal/JournalMicButton.tsx
 *
 * Today's way into the journal. Rendered only for an account the journal is
 * open to; for anyone else (a guest, an account not on the list) it is
 * nothing, and nothing of the journal is loaded.
 *
 * This file is all Today's bundle carries. The button, its spacer, the
 * toast-avoiding placement and the uploader are in `JournalMicFloating`,
 * loaded once `access` says yes; the recorder sheet loads on first tap.
 */

import { lazy, Suspense } from 'react'
import { useJournalAccess } from '../../hooks/journalGate'

const JournalMicFloating = lazy(() => import('./JournalMicFloating'))

export function JournalMicButton() {
  const access = useJournalAccess()
  if (!access.allowed || !access.userId) return null
  return (
    <Suspense fallback={null}>
      <JournalMicFloating userId={access.userId} secondsLeftToday={access.secondsLeftToday} offline={access.forced} />
    </Suspense>
  )
}
