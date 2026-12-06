/**
 * components/journal/JournalMicFloating.tsx
 *
 * Today's record button itself, loaded lazily by `JournalMicButton` once the
 * journal is known to be open to this account: one round button,
 * bottom-right, that opens the recorder.
 *
 * Placement, each rule from a measured clash:
 * - on a phone it sits above the tab bar and the home indicator (the same
 *   4.5rem + inset the toast dock uses, plus a gap), and clears the right
 *   safe area in landscape;
 * - it renders a spacer in the page's flow as tall as itself, so the last
 *   task row can always scroll clear of it;
 * - it sits under sheets, the toast dock, menus and the sidebar (z-30), and
 *   while a toast is up in its corner it moves up above the toast, so it
 *   never covers Undo.
 *
 * Not cyan: on Today the accent means "act now" (docs/design/README.md rule
 * 4) and this button is a standing way in, not the next thing to do. It is a
 * raised neutral surface with a strong outline; Start inside the sheet is
 * the cyan act.
 *
 * Also mounts the uploader, so anything left on the device is sent on load,
 * on reconnect and on return to the page.
 */

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useJournalUploader } from '../../hooks/useJournal'

const JournalRecordHost = lazy(() => import('./JournalRecordHost'))

/** The gap kept between the button and a toast under it. */
const TOAST_GAP_PX = 12

interface JournalMicFloatingProps {
  userId: string
  secondsLeftToday: number
  /** Dev override: show the button, send nothing. */
  offline: boolean
}

export default function JournalMicFloating({ userId, secondsLeftToday, offline }: JournalMicFloatingProps) {
  const [open, setOpen] = useState(false)
  useJournalUploader(userId, !offline)

  return (
    <>
      {/* The button's height plus air, in the flow, so nothing scrolls under it for good. */}
      <div aria-hidden data-testid="journal-mic-spacer" className="h-[4.5rem]" />
      <FloatingMic onClick={() => setOpen(true)} />
      {open && (
        <Suspense fallback={null}>
          <JournalRecordHost userId={userId} secondsLeftToday={secondsLeftToday} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  )
}

function FloatingMic({ onClick }: { onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const lift = useToastLift(ref)
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-label="Record a journal entry"
      title="Record a journal entry"
      data-testid="journal-mic"
      style={lift > 0 ? { transform: `translateY(-${lift}px)` } : undefined}
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-[calc(1rem+env(safe-area-inset-right))] z-30 flex h-14 w-14 items-center justify-center rounded-full border border-share-outlineStrong bg-share-surfaceContainerHighest text-share-onBg shadow-lg shadow-black/40 transition-[transform,background-color] duration-200 hover:bg-share-surfaceContainerHigh focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-share-onBg focus-visible:ring-offset-2 focus-visible:ring-offset-share-bg motion-reduce:transition-none md:bottom-6 lg:right-6 short:bottom-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
    </button>
  )
}

/**
 * How far the button must rise to clear any toast in its column. Toasts dock
 * in the same corner (`.toast-dock`), above the tab bar on a phone and
 * bottom-right from `lg`, and come and go with the page's state, so they are
 * watched rather than wired in.
 */
function useToastLift(ref: React.RefObject<HTMLButtonElement | null>): number {
  const [lift, setLift] = useState(0)
  const liftRef = useRef(0)

  const measure = useRef(() => {})
  useLayoutEffect(() => {
    measure.current = () => {
      const button = ref.current
      if (!button) return
      const rect = button.getBoundingClientRect()
      // Where the button sits with no lift applied.
      const left = rect.left
      const right = rect.right
      const bottom = rect.bottom + liftRef.current
      let needed = 0
      for (const dock of Array.from(document.querySelectorAll<HTMLElement>('.toast-dock'))) {
        // The visible box is the dock's content; the dock itself may span the width.
        const boxes = Array.from(dock.children).map((c) => c.getBoundingClientRect())
        if (boxes.length === 0) boxes.push(dock.getBoundingClientRect())
        for (const box of boxes) {
          if (box.width === 0 || box.height === 0) continue
          if (box.right <= left || box.left >= right) continue
          // Wholly above the button where it rests: no clash.
          if (box.bottom <= bottom - rect.height - TOAST_GAP_PX) continue
          needed = Math.max(needed, bottom - box.top + TOAST_GAP_PX)
        }
      }
      if (needed !== liftRef.current) {
        liftRef.current = needed
        setLift(needed)
      }
    }
  })

  useEffect(() => {
    let frame = 0
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => measure.current())
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [])

  return lift
}
