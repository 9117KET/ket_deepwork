/**
 * components/ui/BlockStrip.tsx
 *
 * A row of equal blocks, filled from the left: the app's one picture of time.
 * The task row and the day gauge draw their own; this is the same picture for
 * the screens around them (Review's days, the phone Focus strip, a challenge
 * member's planned time).
 *
 * Purely a drawing: it is `aria-hidden`, and the caller says the same thing in
 * words or wraps it in a `role="meter"`. The fills come from
 * `domain/blockStrip.ts`.
 */

import type { BlockFill } from '../../domain/blockStrip'

const TONES = {
  /** Worked time: solid cyan earned on the timer, faded cyan logged by hand. */
  primary: { solid: 'bg-share-primary', faded: 'bg-share-primary/45' },
  /** "Done" on the challenge screens, where cyan belongs to the one button. */
  done: { solid: 'bg-share-done', faded: 'bg-share-done/45' },
} as const

interface BlockStripProps {
  fills: BlockFill[]
  tone?: keyof typeof TONES
  /** Height and gap; defaults to an 10px strip with 3px gaps. */
  className?: string
  testId?: string
}

export function BlockStrip({ fills, tone = 'primary', className = 'h-2.5 gap-[3px]', testId }: BlockStripProps) {
  const colours = TONES[tone]
  return (
    <span aria-hidden="true" data-testid={testId} className={`flex min-w-0 ${className}`}>
      {fills.map((fill, index) => (
        <span key={index} className="flex h-full min-w-0 flex-1 overflow-hidden rounded-sm bg-share-hairline">
          {fill.solid > 0 && <span className={`h-full ${colours.solid}`} style={{ width: `${fill.solid * 100}%` }} />}
          {fill.faded > 0 && <span className={`h-full ${colours.faded}`} style={{ width: `${fill.faded * 100}%` }} />}
        </span>
      ))}
    </span>
  )
}
