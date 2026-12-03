import { describe, expect, it } from 'vitest'
import { latestEchoWindowEnd } from './localStorageState'

// Regression guard for a lost tick (found 3 Dec 2026). After this device writes
// a day it ignores that day's remote row for 3 seconds, as its own echo. A tick
// made on another device inside those 3 seconds arrived, was skipped, and was
// never looked at again, because Convex does not deliver an unchanged row
// twice. This device kept the unticked copy and its next edit erased the tick
// on the server. `latestEchoWindowEnd` says when to look again.
describe('latestEchoWindowEnd', () => {
  const now = 10_000

  it('is null when no remote day is inside an echo window', () => {
    expect(latestEchoWindowEnd(['2026-12-03'], new Map(), now)).toBeNull()
    expect(latestEchoWindowEnd([], new Map([['2026-12-03', now + 3000]]), now)).toBeNull()
  })

  it('is the end of the window for a day that was just skipped', () => {
    expect(latestEchoWindowEnd(['2026-12-03'], new Map([['2026-12-03', now + 3000]]), now)).toBe(now + 3000)
  })

  it('ignores a window that has already closed, so the re-check cannot loop', () => {
    expect(latestEchoWindowEnd(['2026-12-03'], new Map([['2026-12-03', now]]), now)).toBeNull()
    expect(latestEchoWindowEnd(['2026-12-03'], new Map([['2026-12-03', now - 1]]), now)).toBeNull()
  })

  it('ignores a window for a day the server did not send', () => {
    expect(latestEchoWindowEnd(['2026-12-02'], new Map([['2026-12-03', now + 3000]]), now)).toBeNull()
  })

  it('waits for the last of several open windows', () => {
    const windows = new Map([
      ['2026-12-02', now + 500],
      ['2026-12-03', now + 2500],
    ])
    expect(latestEchoWindowEnd(['2026-12-02', '2026-12-03'], windows, now)).toBe(now + 2500)
  })
})
