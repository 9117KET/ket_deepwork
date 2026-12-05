/**
 * The client keeps its own copy of the numbers it shares with the server, so
 * the journal's chunks do not pull in the server's rules module. This pins the
 * two copies together: change one side and this fails.
 */

import { describe, expect, it } from 'vitest'
import * as server from '../../convex/_shared/journalRules'
import * as recorder from './journalRecorder'
import { JOURNAL_MODES } from './journalModes'
import { claimedDuration } from '../storage/journalOutbox'

describe('journal: client and server agree on the shared rules', () => {
  it('the numbers match', () => {
    expect(recorder.MAX_ENTRY_SEC).toBe(server.MAX_ENTRY_SEC)
    expect(recorder.DAILY_ALLOWANCE_SEC).toBe(server.DAILY_ALLOWANCE_SEC)
    expect(recorder.STALE_TRANSCRIBING_MS).toBe(server.STALE_TRANSCRIBING_MS)
    expect(recorder.MAX_TEXT_CHARS).toBe(server.MAX_TEXT_CHARS)
  })

  it('the modes match, in order', () => {
    expect(JOURNAL_MODES.map((m) => m.id)).toEqual([...server.JOURNAL_MODES])
  })

  it('a claimed length never exceeds the longest entry', () => {
    expect(claimedDuration(10_000)).toBe(server.MAX_ENTRY_SEC)
    expect(claimedDuration(0)).toBe(1)
  })
})
