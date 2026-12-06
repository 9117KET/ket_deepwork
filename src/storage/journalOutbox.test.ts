/**
 * The outbox rules on the in-memory implementation. The IndexedDB one has the
 * same interface and is driven for real in Chromium by
 * e2e/journal-recorder.spec.ts (`/dev/recorder?store=idb`): there is no
 * in-process IndexedDB here, and no dependency is added for one.
 */

import { describe, expect, it, vi } from 'vitest'
import {
  ACCOUNT_CHANGED,
  STALE_RECORDING_MS,
  claimedDuration,
  createMemoryOutbox,
  LiveLockUnavailable,
  heldLiveIds,
  holdLiveLock,
  markLive,
  messageEndsPass,
  postToUploadUrl,
  recoverInterrupted,
  returnedRefusal,
  uploadOutbox,
  type NewOutboxItem,
  type UploadDeps,
} from './journalOutbox'

const T0 = 1_800_000_000_000

function clock(start = T0) {
  let t = start
  return { now: () => t, advance: (ms: number) => (t += ms) }
}

function item(clientId: string, userId = 'me', recordedAt = T0): NewOutboxItem {
  return { clientId, userId, mode: 'capture', date: '2026-12-05', recordedAt, mimeType: 'audio/webm;codecs=opus' }
}

const chunk = (text = 'abc') => new Blob([text], { type: 'audio/webm' })

class Refusal extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

function deps(overrides: Partial<UploadDeps> = {}) {
  const calls: string[] = []
  const created: unknown[] = []
  const d: UploadDeps = {
    currentUserId: () => 'me',
    serverUserId: vi.fn(async () => 'me'),
    errorEndsPass: (e) => /No connection|Failed to fetch|Not authenticated/.test(e instanceof Error ? e.message : String(e)),
    generateUploadUrl: vi.fn(async () => {
      calls.push('url')
      return 'https://upload.example/1'
    }),
    postAudio: vi.fn(async (_url: string, blob: Blob, contentType: string) => {
      calls.push(`post:${contentType}:${blob.size}`)
      return 'storage-1'
    }),
    createVoiceEntry: vi.fn(async (args) => {
      calls.push(`create:${args.clientId}`)
      created.push(args)
      return { entryId: 'e1', status: 'transcribing' }
    }),
    errorCode: (e) => (e instanceof Refusal ? e.code : null),
    errorMessage: (e) => (e instanceof Error ? e.message : String(e)),
    ...overrides,
  }
  return { d, calls, created }
}

async function completeItem(outbox: ReturnType<typeof createMemoryOutbox>, clientId: string, userId = 'me', recordedAt = T0) {
  await outbox.start(item(clientId, userId, recordedAt))
  await outbox.appendChunk(clientId, chunk(), 5)
  await outbox.appendChunk(clientId, chunk('defg'), 9)
  await outbox.markComplete(clientId, { cutShort: false, durationSec: 9 })
}

describe('rule 1: the item exists before audio, and chunks land one at a time', () => {
  it('start makes a recording item with no audio; each chunk is appended and moves the duration', async () => {
    const outbox = createMemoryOutbox()
    await outbox.start(item('a'))
    expect(await outbox.get('a')).toMatchObject({ state: 'recording', chunkCount: 0, durationSec: 0, cutShort: false })
    await outbox.appendChunk('a', chunk('12345'), 5)
    await outbox.appendChunk('a', chunk('678'), 10)
    const after = await outbox.get('a')
    expect(after).toMatchObject({ chunkCount: 2, sizeBytes: 8, durationSec: 10 })
    const blob = await outbox.readBlob('a')
    expect(blob?.type).toBe('audio/webm;codecs=opus')
    expect(await blob?.text()).toBe('12345678')
  })

  it('Stop and the cap complete it whole; the track ending completes it cut short', async () => {
    const outbox = createMemoryOutbox()
    await outbox.start(item('stopped'))
    await outbox.appendChunk('stopped', chunk(), 4)
    await outbox.markComplete('stopped', { cutShort: false, durationSec: 7 })
    expect(await outbox.get('stopped')).toMatchObject({ state: 'complete', cutShort: false, durationSec: 7 })

    await outbox.start(item('cut'))
    await outbox.appendChunk('cut', chunk(), 30)
    await outbox.markComplete('cut', { cutShort: true, durationSec: 31 })
    expect(await outbox.get('cut')).toMatchObject({ state: 'complete', cutShort: true, durationSec: 31 })
  })
})

describe('rule 2: a recording whose tab was killed', () => {
  it('with chunks becomes complete and cut short', async () => {
    const c = clock()
    const outbox = createMemoryOutbox(c.now)
    await outbox.start(item('killed'))
    await outbox.appendChunk('killed', chunk(), 15)
    c.advance(STALE_RECORDING_MS + 1)
    const changed = await recoverInterrupted(outbox, 'me', c.now())
    expect(changed).toEqual({ completed: ['killed'], removed: [], waiting: [] })
    expect(await outbox.get('killed')).toMatchObject({ state: 'complete', cutShort: true, chunkCount: 1, durationSec: 15 })
  })

  it('with no chunk is removed', async () => {
    const c = clock()
    const outbox = createMemoryOutbox(c.now)
    await outbox.start(item('empty'))
    c.advance(STALE_RECORDING_MS + 1)
    expect(await recoverInterrupted(outbox, 'me', c.now())).toEqual({ completed: [], removed: ['empty'], waiting: [] })
    expect(await outbox.get('empty')).toBeNull()
  })

  it('leaves alone a recording still live in this tab, or written to a moment ago (another tab)', async () => {
    const c = clock()
    const outbox = createMemoryOutbox(c.now)
    await outbox.start(item('fresh'))
    await outbox.appendChunk('fresh', chunk(), 5)
    expect(await recoverInterrupted(outbox, 'me', c.now() + 1000)).toEqual({ completed: [], removed: [], waiting: ['fresh'] })

    await outbox.start(item('live'))
    await outbox.appendChunk('live', chunk(), 5)
    markLive('live', true)
    c.advance(STALE_RECORDING_MS + 1)
    const changed = await recoverInterrupted(outbox, 'me', c.now())
    expect(changed.completed).toEqual(['fresh'])
    expect((await outbox.get('live'))?.state).toBe('recording')
    markLive('live', false)
  })

  it("never touches another user's recording", async () => {
    const c = clock()
    const outbox = createMemoryOutbox(c.now)
    await outbox.start(item('theirs', 'someone-else'))
    c.advance(STALE_RECORDING_MS + 1)
    await recoverInterrupted(outbox, 'me', c.now())
    expect((await outbox.get('theirs'))?.state).toBe('recording')
  })

  it('with Web Locks: a held-live recording is never touched, however long ago its last write', async () => {
    const c = clock()
    const outbox = createMemoryOutbox(c.now)
    await outbox.start(item('stalled'))
    await outbox.appendChunk('stalled', chunk(), 5)
    // A slept laptop: an hour without a write, but its tab still holds the lock.
    c.advance(60 * 60 * 1000)
    const result = await recoverInterrupted(outbox, 'me', c.now(), new Set(['stalled']))
    expect(result).toEqual({ completed: [], removed: [], waiting: ['stalled'] })
    expect(await outbox.get('stalled')).toMatchObject({ state: 'recording', chunkCount: 1 })
  })

  it('with Web Locks: an unheld recording is recovered at once, without waiting for the time rule', async () => {
    const c = clock()
    const outbox = createMemoryOutbox(c.now)
    await outbox.start(item('dead'))
    await outbox.appendChunk('dead', chunk(), 5)
    const result = await recoverInterrupted(outbox, 'me', c.now() + 10, new Set())
    expect(result).toEqual({ completed: ['dead'], removed: [], waiting: [] })
  })
})

describe('recovery reads the items before the locks', () => {
  it('a recording that takes its lock and creates its item between the two reads is never seen unheld', async () => {
    const c = clock()
    const outbox = createMemoryOutbox(c.now)
    // An old dead one, to show recovery still works in the same pass.
    await outbox.start(item('dead'))
    await outbox.appendChunk('dead', chunk(), 5)
    const held = new Set<string>()
    const readHeld = async () => {
      // Between the reads, another tab starts recording: lock first, then item.
      held.add('newborn')
      await outbox.start(item('newborn'))
      return new Set(held)
    }
    const result = await recoverInterrupted(outbox, 'me', c.now() + 10, readHeld)
    expect(result.completed).toEqual(['dead'])
    expect(await outbox.get('newborn')).toMatchObject({ state: 'recording' })
    // And a later pass sees it held.
    expect((await recoverInterrupted(outbox, 'me', c.now() + 20, async () => new Set(held))).waiting).toEqual(['newborn'])
  })

  it('the old order (locks read first) would have removed it: the snapshot is what the fix rules out', async () => {
    const c = clock()
    const outbox = createMemoryOutbox(c.now)
    const staleSnapshot = new Set<string>() // read before the recording started
    await outbox.start(item('newborn'))
    const result = await recoverInterrupted(outbox, 'me', c.now(), staleSnapshot)
    expect(result.removed).toEqual(['newborn'])
  })
})

describe('the live lock', () => {
  function fakeLocks() {
    const held = new Map<string, Promise<void>>()
    return {
      held,
      locks: {
        async request(name: string, _o: { mode: 'exclusive' }, cb: () => Promise<void>) {
          const p = cb()
          held.set(name, p)
          await p
          held.delete(name)
        },
        async query() {
          return { held: Array.from(held.keys(), (name) => ({ name })) }
        },
      },
    }
  }

  it('is held from the moment it resolves until freed, and shows in heldLiveIds', async () => {
    const { locks } = fakeLocks()
    const free = await holdLiveLock('abc', locks)
    expect(free).toBeTypeOf('function')
    expect(await heldLiveIds(locks)).toEqual(new Set(['abc']))
    free!()
    await vi.waitFor(async () => expect(await heldLiveIds(locks)).toEqual(new Set()))
  })

  it('without Web Locks: no lock, and null (the time rule applies)', async () => {
    expect(await holdLiveLock('abc', null)).toBeNull()
    expect(await heldLiveIds(null)).toBeNull()
  })

  it('a request not granted within the bound rejects; a grant after that is released at once', async () => {
    vi.useFakeTimers()
    try {
      let grant!: () => Promise<void>
      const locks = {
        request: vi.fn((_n: string, _o: { mode: 'exclusive' }, cb: () => Promise<void>) => {
          grant = cb
          return new Promise<void>(() => {}) // never settles on its own
        }),
        query: async () => ({ held: [] }),
      }
      const pending = holdLiveLock('abc', locks, 1000)
      const outcome = pending.then(
        () => 'resolved',
        (e: unknown) => (e instanceof LiveLockUnavailable ? 'unavailable' : 'other'),
      )
      await vi.advanceTimersByTimeAsync(1000)
      expect(await outcome).toBe('unavailable')
      // Granted late: the callback's promise is already settled, so the browser frees the lock.
      const late = grant()
      let settled = false
      void late.then(() => (settled = true))
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a request that throws or rejects rejects with LiveLockUnavailable, never unhandled', async () => {
    const throwing = {
      request: () => {
        throw new Error('SecurityError')
      },
      query: async () => ({ held: [] }),
    }
    await expect(holdLiveLock('abc', throwing as never, 1000)).rejects.toBeInstanceOf(LiveLockUnavailable)
    const rejecting = {
      request: () => Promise.reject(new Error('AbortError')),
      query: async () => ({ held: [] }),
    }
    await expect(holdLiveLock('abc', rejecting, 1000)).rejects.toBeInstanceOf(LiveLockUnavailable)
  })
})

describe('rule 3: the uploader', () => {
  it('URL → POST with the item’s own type → createVoiceEntry → remove, oldest first, one at a time', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'newer', 'me', T0 + 1000)
    await completeItem(outbox, 'older', 'me', T0)
    const { d, calls, created } = deps()
    const result = await uploadOutbox(outbox, 'me', d)
    expect(result).toEqual({ uploaded: ['older', 'newer'], refused: [], failed: [], stopped: null })
    expect(calls).toEqual([
      'url',
      'post:audio/webm;codecs=opus:7',
      'create:older',
      'url',
      'post:audio/webm;codecs=opus:7',
      'create:newer',
    ])
    expect(created[0]).toEqual({
      clientId: 'older',
      storageId: 'storage-1',
      durationSec: 9,
      mode: 'capture',
      date: '2026-12-05',
      recordedAt: T0,
    })
    expect(await outbox.list('me')).toEqual([])
  })

  it('sends cutShort only when the recording was cut short', async () => {
    const outbox = createMemoryOutbox()
    await outbox.start(item('cut'))
    await outbox.appendChunk('cut', chunk(), 12)
    await outbox.markComplete('cut', { cutShort: true })
    const { d, created } = deps()
    await uploadOutbox(outbox, 'me', d)
    expect(created[0]).toMatchObject({ clientId: 'cut', cutShort: true, durationSec: 12 })
  })

  it('offline: the item stays in place, complete, with the reason, and the pass stops (it would hit every item)', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a', 'me', T0)
    await completeItem(outbox, 'b', 'me', T0 + 1)
    const { d } = deps({
      postAudio: vi.fn(async () => {
        throw new Error('No connection. It will be sent when you are back online.')
      }),
    })
    const result = await uploadOutbox(outbox, 'me', d)
    expect(result.uploaded).toEqual([])
    expect(result.stopped).toEqual({ clientId: 'a', code: null, message: 'No connection. It will be sent when you are back online.' })
    expect(d.createVoiceEntry).not.toHaveBeenCalled()
    expect(await outbox.get('a')).toMatchObject({ state: 'complete', chunkCount: 2, lastError: 'No connection. It will be sent when you are back online.' })
    expect((await outbox.get('b'))?.state).toBe('complete')
  })

  it('removes the item only after createVoiceEntry resolves, never before', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a')
    let release!: () => void
    let seenDuringCreate: unknown = 'unset'
    const { d } = deps({
      createVoiceEntry: vi.fn(async () => {
        seenDuringCreate = await outbox.get('a')
        await new Promise<void>((r) => (release = r))
        return { entryId: 'e', status: 'transcribing' }
      }),
    })
    const pass = uploadOutbox(outbox, 'me', d)
    await vi.waitFor(() => expect(d.createVoiceEntry).toHaveBeenCalled())
    expect(seenDuringCreate).not.toBeNull()
    expect(await outbox.get('a')).not.toBeNull()
    release()
    await pass
    expect(await outbox.get('a')).toBeNull()
  })

  it('POST succeeded, createVoiceEntry threw: the item stays, and the retry sends the SAME clientId, then removes it', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a')
    let fail = true
    const { d, calls } = deps({
      createVoiceEntry: vi.fn(async (args) => {
        calls.push(`create:${args.clientId}`)
        if (fail) throw new Error('Something went wrong')
        return { entryId: 'e', status: 'transcribing' }
      }),
    })
    const first = await uploadOutbox(outbox, 'me', d)
    expect(first.failed).toEqual(['a'])
    expect(calls).toEqual(['url', 'post:audio/webm;codecs=opus:7', 'create:a'])
    expect(await outbox.get('a')).toMatchObject({ state: 'complete', lastError: 'Something went wrong', chunkCount: 2 })
    fail = false
    expect((await uploadOutbox(outbox, 'me', d)).uploaded).toEqual(['a'])
    // The server dedupes on clientId, so the second send can never make a second entry.
    const sent = vi.mocked(d.createVoiceEntry).mock.calls.map(([args]) => args.clientId)
    expect(sent).toEqual(['a', 'a'])
    expect(await outbox.get('a')).toBeNull()
  })

  it('one bad item does not hold the rest: a POST that fails records its reason and the pass goes on', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'bad', 'me', T0)
    await completeItem(outbox, 'good', 'me', T0 + 1)
    let n = 0
    const { d } = deps({
      postAudio: vi.fn(async () => {
        n += 1
        if (n === 1) throw new Error('The upload failed (500). It will be tried again.')
        return 'storage-2'
      }),
    })
    const result = await uploadOutbox(outbox, 'me', d)
    expect(result).toEqual({ uploaded: ['good'], refused: [], failed: ['bad'], stopped: null })
    expect(await outbox.get('bad')).toMatchObject({ state: 'complete', lastError: 'The upload failed (500). It will be tried again.' })
  })

  it('a thrown validation refusal is that item’s alone: its sentence is kept and the pass goes on', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'odd', 'me', T0)
    await completeItem(outbox, 'fine', 'me', T0 + 1)
    const { d } = deps({
      createVoiceEntry: vi.fn(async (args) => {
        if (args.clientId === 'odd') throw new Refusal('journal', 'That date is not valid')
        return { entryId: 'e', status: 'transcribing' }
      }),
    })
    const result = await uploadOutbox(outbox, 'me', d)
    expect(result).toEqual({ uploaded: ['fine'], refused: [], failed: ['odd'], stopped: null })
    expect(await outbox.get('odd')).toMatchObject({ state: 'complete', lastError: 'That date is not valid' })
  })

  it('"The journal isn’t open for this account yet" ends the pass: it would refuse every item', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a', 'me', T0)
    await completeItem(outbox, 'b', 'me', T0 + 1)
    const { d } = deps({
      generateUploadUrl: vi.fn(async () => {
        throw new Refusal('journal', 'The journal isn’t open for this account yet')
      }),
    })
    const result = await uploadOutbox(outbox, 'me', d)
    expect(result.stopped).toMatchObject({ clientId: 'a', code: 'journal' })
    expect(d.generateUploadUrl).toHaveBeenCalledTimes(1)
    expect((await outbox.get('b'))?.lastError).toBeUndefined()
  })

  it('signed out ("Not authenticated") ends the pass', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a', 'me', T0)
    await completeItem(outbox, 'b', 'me', T0 + 1)
    const { d } = deps({
      generateUploadUrl: vi.fn(async () => {
        throw new Error('Not authenticated')
      }),
    })
    expect((await uploadOutbox(outbox, 'me', d)).stopped?.clientId).toBe('a')
    expect(d.generateUploadUrl).toHaveBeenCalledTimes(1)
  })

  it('journalPermanent marks the item refused, goes on to the next, and a refused item is never sent again', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'bad', 'me', T0)
    await completeItem(outbox, 'good', 'me', T0 + 1)
    const { d } = deps({
      createVoiceEntry: vi.fn(async (args) => {
        if (args.clientId === 'bad') throw new Refusal('journalPermanent', "That file isn't an audio recording")
        return { entryId: 'e', status: 'transcribing' }
      }),
    })
    const first = await uploadOutbox(outbox, 'me', d)
    expect(first).toEqual({ uploaded: ['good'], refused: ['bad'], failed: [], stopped: null })
    expect(await outbox.get('bad')).toMatchObject({ state: 'refused', lastError: "That file isn't an audio recording" })
    // Kept on the device: its audio can still be saved as a file.
    expect((await outbox.readBlob('bad'))?.size).toBe(7)

    const { d: again, calls } = deps()
    expect(await uploadOutbox(outbox, 'me', again)).toEqual({ uploaded: [], refused: [], failed: [], stopped: null })
    expect(calls).toEqual([])
  })

  it('a journal refusal leaves the item complete with the server’s sentence and stops the pass', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a', 'me', T0)
    await completeItem(outbox, 'b', 'me', T0 + 1)
    const { d } = deps({
      createVoiceEntry: vi.fn(async () => {
        throw new Refusal('journal', 'Too many recordings are waiting. Delete one or wait until tomorrow.')
      }),
    })
    const result = await uploadOutbox(outbox, 'me', d)
    expect(result.stopped).toMatchObject({ clientId: 'a', code: 'journal' })
    expect(d.createVoiceEntry).toHaveBeenCalledTimes(1)
    expect(await outbox.get('a')).toMatchObject({ state: 'complete', lastError: 'Too many recordings are waiting. Delete one or wait until tomorrow.' })
  })

  it('skips recordings still in progress and drops a complete item with no audio at all', async () => {
    const outbox = createMemoryOutbox()
    await outbox.start(item('live'))
    await outbox.appendChunk('live', chunk(), 5)
    await outbox.start(item('silent'))
    await outbox.markComplete('silent', { cutShort: false })
    const { d, calls } = deps()
    await uploadOutbox(outbox, 'me', d)
    expect(calls).toEqual([])
    expect((await outbox.get('live'))?.state).toBe('recording')
    expect(await outbox.get('silent')).toBeNull()
  })
})

describe("rule 4: another user's items", () => {
  it('are neither listed nor uploaded, and signing out deletes nothing', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'mine', 'me')
    await completeItem(outbox, 'theirs', 'other')
    expect((await outbox.list('me')).map((i) => i.clientId)).toEqual(['mine'])
    const { d, created } = deps()
    await uploadOutbox(outbox, 'me', d)
    expect(created.map((c) => (c as { clientId: string }).clientId)).toEqual(['mine'])
    expect(await outbox.get('theirs')).toMatchObject({ state: 'complete', userId: 'other' })
    // The other account, signed in later, gets its own.
    const { d: d2, created: created2 } = deps({ currentUserId: () => 'other', serverUserId: async () => 'other' })
    await uploadOutbox(outbox, 'other', d2)
    expect(created2.map((c) => (c as { clientId: string }).clientId)).toEqual(['theirs'])
  })

  it('A signs out and B signs in mid-pass: nothing is sent under B, and A’s item is left exactly as it was', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a1', 'A', T0)
    await completeItem(outbox, 'a2', 'A', T0 + 1)
    const before = await outbox.get('a1')
    let who: string | null = 'A'
    const { d, calls } = deps({
      currentUserId: () => who,
      generateUploadUrl: vi.fn(async () => {
        calls.push('url')
        // While the URL is being made, A signs out and B signs in.
        who = 'B'
        return 'https://upload.example/1'
      }),
    })
    const result = await uploadOutbox(outbox, 'A', d)
    expect(result).toEqual({
      uploaded: [],
      refused: [],
      failed: [],
      stopped: { clientId: 'a1', code: ACCOUNT_CHANGED, message: expect.any(String) },
    })
    expect(calls).toEqual(['url'])
    expect(d.postAudio).not.toHaveBeenCalled()
    expect(d.createVoiceEntry).not.toHaveBeenCalled()
    expect(await outbox.get('a1')).toEqual(before)
    expect((await outbox.get('a2'))?.state).toBe('complete')
  })

  it('the account changing after the POST stops before createVoiceEntry', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a1', 'A', T0)
    let who: string | null = 'A'
    const { d } = deps({
      currentUserId: () => who,
      postAudio: vi.fn(async () => {
        who = null // signed out
        return 'storage-1'
      }),
    })
    const result = await uploadOutbox(outbox, 'A', d)
    expect(result.stopped?.code).toBe(ACCOUNT_CHANGED)
    expect(d.createVoiceEntry).not.toHaveBeenCalled()
    expect(await outbox.get('a1')).toMatchObject({ state: 'complete' })
    expect((await outbox.get('a1'))?.lastError).toBeUndefined()
  })

  it('another tab switched the shared token: the server says B while this tab still renders A, so nothing is filed', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a1', 'A', T0)
    const before = await outbox.get('a1')
    const { d } = deps({
      currentUserId: () => 'A', // this tab has not re-rendered yet
      serverUserId: vi.fn(async () => 'B'), // the token in use is B's
    })
    const result = await uploadOutbox(outbox, 'A', d)
    expect(result.stopped).toMatchObject({ clientId: 'a1', code: ACCOUNT_CHANGED })
    expect(d.serverUserId).toHaveBeenCalledTimes(1)
    expect(d.createVoiceEntry).not.toHaveBeenCalled()
    expect(await outbox.get('a1')).toEqual(before)
  })

  it('the server is asked right before filing, after the upload, every item', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a', 'me', T0)
    await completeItem(outbox, 'b', 'me', T0 + 1)
    const order: string[] = []
    const { d } = deps({
      serverUserId: vi.fn(async () => {
        order.push('who')
        return 'me'
      }),
      postAudio: vi.fn(async () => {
        order.push('post')
        return 's'
      }),
      createVoiceEntry: vi.fn(async () => {
        order.push('create')
        return { entryId: 'e', status: 'transcribing' }
      }),
    })
    await uploadOutbox(outbox, 'me', d)
    expect(order).toEqual(['post', 'who', 'create', 'post', 'who', 'create'])
  })

  it('a pass for an account that is not the signed-in one sends nothing', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a1', 'A')
    const { d, calls } = deps({ currentUserId: () => 'B' })
    await uploadOutbox(outbox, 'A', d)
    expect(calls).toEqual([])
  })
})

describe('rule 6: a refused item', () => {
  it('can be read whole as a file and removed only by asking', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'r')
    await outbox.markRefused('r', 'That recording is too large to keep')
    const blob = await outbox.readBlob('r')
    expect(blob?.type).toBe('audio/webm;codecs=opus')
    expect(await blob?.text()).toBe('abcdefg')
    await outbox.remove('r')
    expect(await outbox.get('r')).toBeNull()
  })
})

describe('the rest', () => {
  it('subscribers hear every change', async () => {
    const outbox = createMemoryOutbox()
    const heard = vi.fn()
    const off = outbox.subscribe(heard)
    await outbox.start(item('a'))
    await outbox.appendChunk('a', chunk(), 1)
    await outbox.markComplete('a', { cutShort: false })
    await outbox.setError('a', 'x')
    await outbox.setError('a', undefined)
    expect((await outbox.get('a'))?.lastError).toBeUndefined()
    await outbox.remove('a')
    expect(heard).toHaveBeenCalledTimes(6)
    off()
    await outbox.start(item('b'))
    expect(heard).toHaveBeenCalledTimes(6)
  })

  it('claims 1 to 600 whole seconds', () => {
    expect(claimedDuration(0)).toBe(1)
    expect(claimedDuration(12.4)).toBe(12)
    expect(claimedDuration(612)).toBe(600)
  })

  it('posts the blob with the given audio Content-Type and returns the storage id', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ storageId: 'kg2' }), { status: 200 })) as unknown as typeof fetch
    // A blob that lost its type on the way: the stored type is what is sent.
    const blob = new Blob(['x'])
    expect(await postToUploadUrl('https://u', blob, 'audio/mp4', fetchImpl)).toBe('kg2')
    expect(fetchImpl).toHaveBeenCalledWith('https://u', { method: 'POST', headers: { 'Content-Type': 'audio/mp4' }, body: blob })
    const failing = vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch
    await expect(postToUploadUrl('https://u', blob, 'audio/mp4', failing)).rejects.toThrow('The upload failed (500)')
    // A body that is not JSON is a sentence, never a raw parse error.
    const garbled = vi.fn(async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch
    await expect(postToUploadUrl('https://u', blob, 'audio/mp4', garbled)).rejects.toThrow(
      'The upload did not return a file id. It will be tried again.',
    )
  })

  it('pass-ending sentences are the ones that hold for every item', () => {
    expect(messageEndsPass('The journal isn’t open for this account yet')).toBe(true)
    expect(messageEndsPass("The journal isn't open for this account yet")).toBe(true)
    expect(messageEndsPass('Too many recordings are waiting. Delete one or wait until tomorrow.')).toBe(true)
    expect(messageEndsPass('Not authenticated')).toBe(true)
    expect(messageEndsPass('That date is not valid')).toBe(false)
  })

  it('the uploader sends the item’s stored mimeType, whatever the rebuilt blob says', async () => {
    const outbox = createMemoryOutbox()
    await outbox.start(item('a'))
    await outbox.appendChunk('a', new Blob(['abc']), 3)
    await outbox.markComplete('a', { cutShort: false })
    const seen: string[] = []
    const { d } = deps({
      postAudio: vi.fn(async (_u: string, _b: Blob, contentType: string) => {
        seen.push(contentType)
        return 's'
      }),
    })
    await uploadOutbox(outbox, 'me', d)
    expect(seen).toEqual(['audio/webm;codecs=opus'])
  })
})

describe('contract Amendment 1: refusals createVoiceEntry returns instead of throwing', () => {
  it('a returned journalPermanent marks the item refused, goes on, and it is never re-sent', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'bad', 'me', T0)
    await completeItem(outbox, 'good', 'me', T0 + 1)
    const { d } = deps({
      createVoiceEntry: vi.fn(async (args) =>
        args.clientId === 'bad'
          ? { refused: true, code: 'journalPermanent', message: 'That recording is too large to keep' }
          : { entryId: 'e', status: 'transcribing' },
      ),
    })
    expect(await uploadOutbox(outbox, 'me', d)).toEqual({ uploaded: ['good'], refused: ['bad'], failed: [], stopped: null })
    expect(await outbox.get('bad')).toMatchObject({ state: 'refused', lastError: 'That recording is too large to keep' })
    const { d: again, calls } = deps()
    await uploadOutbox(outbox, 'me', again)
    expect(calls).toEqual([])
    expect((await outbox.get('bad'))?.state).toBe('refused')
  })

  it('a returned journal refusal leaves the item complete with the sentence and stops the pass', async () => {
    const outbox = createMemoryOutbox()
    await completeItem(outbox, 'a', 'me', T0)
    await completeItem(outbox, 'b', 'me', T0 + 1)
    const message = 'Too many recordings are waiting. Delete one or wait until tomorrow.'
    const { d } = deps({ createVoiceEntry: vi.fn(async () => ({ refused: true, code: 'journal', message })) })
    const result = await uploadOutbox(outbox, 'me', d)
    expect(result).toEqual({ uploaded: [], refused: [], failed: [], stopped: { clientId: 'a', code: 'journal', message } })
    expect(d.createVoiceEntry).toHaveBeenCalledTimes(1)
    expect(await outbox.get('a')).toMatchObject({ state: 'complete', lastError: message, chunkCount: 2 })
    expect((await outbox.get('b'))?.state).toBe('complete')
  })

  it('an ordinary result is not a refusal', () => {
    expect(returnedRefusal({ entryId: 'e', status: 'held' })).toBeNull()
    expect(returnedRefusal(null)).toBeNull()
    expect(returnedRefusal({ refused: true, code: 'journalPermanent', message: 'x' })).toEqual({ code: 'journalPermanent', message: 'x' })
  })
})
