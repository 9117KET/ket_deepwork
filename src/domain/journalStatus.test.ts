import { describe, expect, it } from 'vitest'
import { entryStatusLine } from './journalStatus'

const NOW = 1_800_000_000_000

describe('entryStatusLine', () => {
  it('nothing for a ready entry', () => {
    expect(entryStatusLine({ status: 'ready', updatedAt: NOW }, NOW)).toBeNull()
  })

  it('"Transcribing…" with no Try again for ten minutes, then Try again', () => {
    expect(entryStatusLine({ status: 'transcribing', updatedAt: NOW - 10 * 60 * 1000 }, NOW)).toEqual({ text: 'Transcribing…', retry: false })
    expect(entryStatusLine({ status: 'transcribing', updatedAt: NOW - 10 * 60 * 1000 - 1 }, NOW)).toEqual({ text: 'Still transcribing after 10 minutes.', retry: true })
  })

  it('failed and both held reasons offer Try again', () => {
    expect(entryStatusLine({ status: 'failed', updatedAt: NOW }, NOW)).toEqual({ text: "Couldn't transcribe", retry: true })
    expect(entryStatusLine({ status: 'held', heldReason: 'allowance', updatedAt: NOW }, NOW)).toEqual({ text: 'Will be transcribed tomorrow', retry: true })
    expect(entryStatusLine({ status: 'held', heldReason: 'tooLarge', updatedAt: NOW }, NOW)).toEqual({ text: 'Too long to transcribe automatically', retry: true })
  })
})
