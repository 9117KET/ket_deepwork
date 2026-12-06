/**
 * convex/_shared/journalRules.test.ts: the journal's pure rules.
 * Run with: npm run test:convex (the `_shared` tests live under convex/).
 */
import { describe, expect, test } from 'vitest'
import {
  DAILY_ALLOWANCE_SEC,
  EMPTY_TRANSCRIPT_TEXT,
  FLOOR_BYTES_PER_SEC,
  JOURNAL_MODES,
  MAX_ATTEMPTS,
  MAX_CLIENT_ID,
  MAX_ENTRY_SEC,
  MAX_MANUAL_RETRIES_PER_DAY,
  MAX_HELD_ENTRIES,
  MAX_TEXT_CHARS,
  MAX_TRANSCRIBING_ENTRIES,
  STALE_TRANSCRIBING_MS,
  TRANSCRIBE_MAX_BYTES,
  UPLOAD_CEILING_BYTES,
  bytesToBase64,
  clampDurationSec,
  isIsoDate,
  isJournalMode,
  isStaleTranscription,
  isValidClientId,
  reportedSeconds,
  reservedSeconds,
  retryDelayMs,
  transcriptText,
  utcDay,
} from './journalRules'

describe('constants', () => {
  test('match the contract', () => {
    expect(JOURNAL_MODES).toEqual(['capture', 'slipped', 'work', 'goodThings', 'weekly'])
    expect(MAX_ENTRY_SEC).toBe(600)
    expect(DAILY_ALLOWANCE_SEC).toBe(1800)
    expect(TRANSCRIBE_MAX_BYTES).toBe(8 * 1024 * 1024)
    expect(UPLOAD_CEILING_BYTES).toBe(25 * 1024 * 1024)
    expect(MAX_HELD_ENTRIES).toBe(20)
    expect(MAX_TRANSCRIBING_ENTRIES).toBe(5)
    expect(MAX_ATTEMPTS).toBe(3)
    expect(MAX_MANUAL_RETRIES_PER_DAY).toBe(3)
    expect(STALE_TRANSCRIBING_MS).toBe(10 * 60 * 1000)
    expect(MAX_TEXT_CHARS).toBe(50000)
    expect(MAX_CLIENT_ID).toBe(64)
  })
})

describe('utcDay', () => {
  test('is the UTC calendar day, whatever the local zone', () => {
    expect(utcDay(Date.UTC(2026, 11, 5, 0, 0, 0))).toBe('2026-12-05')
    expect(utcDay(Date.UTC(2026, 11, 5, 23, 59, 59))).toBe('2026-12-05')
    expect(utcDay(Date.UTC(2026, 11, 6, 0, 0, 0))).toBe('2026-12-06')
  })
})

describe('isIsoDate', () => {
  test('takes a real day only', () => {
    expect(isIsoDate('2026-12-05')).toBe(true)
    expect(isIsoDate('2028-02-29')).toBe(true)
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(isIsoDate('2026-1-5')).toBe(false)
    expect(isIsoDate('2026-12-05T00:00')).toBe(false)
    expect(isIsoDate('')).toBe(false)
  })
})

describe('isJournalMode', () => {
  test('knows the five modes and nothing else', () => {
    for (const m of JOURNAL_MODES) expect(isJournalMode(m)).toBe(true)
    expect(isJournalMode('Capture')).toBe(false)
    expect(isJournalMode('')).toBe(false)
    expect(isJournalMode('toString')).toBe(false)
  })
})

describe('isValidClientId', () => {
  test('1 to 64 characters of letters, digits, dash and underscore', () => {
    expect(isValidClientId('a')).toBe(true)
    expect(isValidClientId('rec_2026-12-05_AbC9')).toBe(true)
    expect(isValidClientId('x'.repeat(64))).toBe(true)
    expect(isValidClientId('x'.repeat(65))).toBe(false)
    expect(isValidClientId('')).toBe(false)
    expect(isValidClientId('has space')).toBe(false)
    expect(isValidClientId('slash/no')).toBe(false)
    expect(isValidClientId('ünïcode')).toBe(false)
  })
})

describe('clampDurationSec', () => {
  test('whole seconds from 1 to 600', () => {
    expect(clampDurationSec(0)).toBe(1)
    expect(clampDurationSec(-50)).toBe(1)
    expect(clampDurationSec(42.4)).toBe(42)
    expect(clampDurationSec(600)).toBe(600)
    expect(clampDurationSec(99999)).toBe(600)
  })

  test('a claim that is not a number reserves the longest recording', () => {
    expect(clampDurationSec(Number.NaN)).toBe(600)
    expect(clampDurationSec(Number.POSITIVE_INFINITY)).toBe(600)
  })
})

describe('reservedSeconds', () => {
  test('a 4 MB file claiming 1 s reserves at least the size floor', () => {
    const fourMb = 4 * 1024 * 1024
    expect(reservedSeconds(1, fourMb)).toBe(Math.floor(fourMb / FLOOR_BYTES_PER_SEC))
    expect(reservedSeconds(1, fourMb)).toBe(262)
  })

  test('a real recording is never over-reserved: the claim wins on the measured files', () => {
    expect(reservedSeconds(600, 2_262_709)).toBe(600) // 600 s of AAC
    expect(reservedSeconds(599.88, 2_159_915)).toBe(600) // 599.88 s of Chrome WebM/Opus
    expect(Math.floor(2_262_709 / FLOOR_BYTES_PER_SEC)).toBeLessThanOrEqual(600)
    // Chromium's MP4 near 89 kbps: 600 s is about 6.7 MB, still under 600 s at the floor rate.
    expect(reservedSeconds(600, Math.round((89_000 / 8) * 600))).toBe(600)
    expect(reservedSeconds(30, 8)).toBe(30)
  })

  test('never above the longest recording, and a size that is not a number reserves it', () => {
    expect(FLOOR_BYTES_PER_SEC).toBe(16_000)
    expect(reservedSeconds(1, 25 * 1024 * 1024)).toBe(MAX_ENTRY_SEC)
    expect(reservedSeconds(1, Number.NaN)).toBe(MAX_ENTRY_SEC)
    expect(reservedSeconds(1, 0)).toBe(1)
    expect(reservedSeconds(1, -5)).toBe(1)
    expect(reservedSeconds(Number.NaN, 8)).toBe(MAX_ENTRY_SEC)
  })
})

describe('isStaleTranscription', () => {
  const now = Date.UTC(2026, 11, 5, 12)
  test('only a transcribing entry, only after ten minutes', () => {
    expect(isStaleTranscription({ status: 'transcribing', updatedAt: now - STALE_TRANSCRIBING_MS + 1 }, now)).toBe(false)
    expect(isStaleTranscription({ status: 'transcribing', updatedAt: now - STALE_TRANSCRIBING_MS }, now)).toBe(true)
    expect(isStaleTranscription({ status: 'failed', updatedAt: 0 }, now)).toBe(false)
    expect(isStaleTranscription({ status: 'ready', updatedAt: 0 }, now)).toBe(false)
  })
})

describe('retryDelayMs', () => {
  test('30 s after the first failure, 2 min after the second', () => {
    expect(retryDelayMs(1)).toBe(30_000)
    expect(retryDelayMs(2)).toBe(120_000)
  })
})

describe('transcriptText', () => {
  test('trims, says so when nothing was heard, and cuts at the limit', () => {
    expect(transcriptText('  hello  ')).toBe('hello')
    expect(transcriptText('   ')).toBe(EMPTY_TRANSCRIPT_TEXT)
    expect(transcriptText('')).toBe(EMPTY_TRANSCRIPT_TEXT)
    expect(transcriptText('a'.repeat(MAX_TEXT_CHARS + 10))).toHaveLength(MAX_TEXT_CHARS)
  })
})

describe('reportedSeconds', () => {
  test('a positive finite length, rounded; anything else is null', () => {
    expect(reportedSeconds(600.02)).toBe(600)
    expect(reportedSeconds(0.2)).toBe(1)
    expect(reportedSeconds(0)).toBeNull()
    expect(reportedSeconds(-3)).toBeNull()
    expect(reportedSeconds(Number.NaN)).toBeNull()
    expect(reportedSeconds('600')).toBeNull()
    expect(reportedSeconds(undefined)).toBeNull()
  })
})

describe('bytesToBase64', () => {
  test('matches the standard encoding, across chunk boundaries', () => {
    expect(bytesToBase64(new Uint8Array([]))).toBe('')
    expect(bytesToBase64(new TextEncoder().encode('Man'))).toBe('TWFu')
    expect(bytesToBase64(new Uint8Array([0, 255, 128]))).toBe('AP+A')
    const big = new Uint8Array(0x8000 * 2 + 7).map((_, i) => i % 256)
    const decoded = Uint8Array.from(atob(bytesToBase64(big)), (c) => c.charCodeAt(0))
    expect(decoded).toEqual(big)
  })
})
