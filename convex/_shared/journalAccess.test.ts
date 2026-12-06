/**
 * convex/_shared/journalAccess.test.ts: who may use the journal.
 * Run with: npm run test:convex.
 */
import { describe, expect, test } from 'vitest'
import { isJournalEmail } from './journalAccess'

describe('isJournalEmail', () => {
  test('a listed address is in; list entries are trimmed and lower-cased', () => {
    expect(isJournalEmail('kin@example.com', 'kin@example.com')).toBe(true)
    expect(isJournalEmail('kin@example.com', ' Kin@Example.com , sam@example.com')).toBe(true)
    expect(isJournalEmail('sam@example.com', 'kin@example.com,sam@example.com')).toBe(true)
  })

  test('the stored address must match exactly: case or a space makes another account', () => {
    expect(isJournalEmail('Kin@example.com', 'kin@example.com')).toBe(false)
    expect(isJournalEmail(' kin@example.com', 'kin@example.com')).toBe(false)
    expect(isJournalEmail('kin@example.com ', 'kin@example.com')).toBe(false)
    expect(isJournalEmail('kin@example.co', 'kin@example.com')).toBe(false)
  })

  test('unset or empty means nobody', () => {
    expect(isJournalEmail('kin@example.com', undefined)).toBe(false)
    expect(isJournalEmail('kin@example.com', '')).toBe(false)
    expect(isJournalEmail('kin@example.com', ' , ,')).toBe(false)
  })

  test('no email is never in', () => {
    expect(isJournalEmail(null, 'kin@example.com')).toBe(false)
    expect(isJournalEmail(undefined, 'kin@example.com')).toBe(false)
    expect(isJournalEmail('', ',')).toBe(false)
  })

  test('reads JOURNAL_EMAILS when no list is passed', () => {
    const before = process.env.JOURNAL_EMAILS
    try {
      process.env.JOURNAL_EMAILS = 'kin@example.com'
      expect(isJournalEmail('kin@example.com')).toBe(true)
      delete process.env.JOURNAL_EMAILS
      expect(isJournalEmail('kin@example.com')).toBe(false)
    } finally {
      if (before === undefined) delete process.env.JOURNAL_EMAILS
      else process.env.JOURNAL_EMAILS = before
    }
  })
})
