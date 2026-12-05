/**
 * The recording session over fake devices: every rule in recordingSession.ts
 * that a real browser cannot be made to show on demand (a permission prompt
 * answered after the sheet closed, a full disk, a final chunk that comes late
 * or never).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecorderEvent } from '../domain/journalRecorder'
import { LiveLockUnavailable, createMemoryOutbox, holdLiveLock, recoverInterrupted, type Outbox } from '../storage/journalOutbox'
import {
  FINAL_CHUNK_WAIT_MS,
  FINISHED_ELSEWHERE_MESSAGE,
  GONE_MESSAGE,
  LOCK_FAILED_MESSAGE,
  NOTHING_RECORDED_MESSAGE,
  createRecordingSession,
  type RecorderLike,
  type SessionDeps,
  type StreamLike,
  type TrackLike,
} from './recordingSession'

const T0 = 1_800_000_000_000

class FakeTrack implements TrackLike {
  stopped = false
  private ended: (() => void)[] = []
  stop() {
    this.stopped = true
  }
  addEventListener(_type: 'ended', listener: () => void) {
    this.ended.push(listener)
  }
  end() {
    this.ended.forEach((l) => l())
  }
}

class FakeStream implements StreamLike {
  track = new FakeTrack()
  getTracks() {
    return [this.track]
  }
  getAudioTracks() {
    return [this.track]
  }
}

class FakeRecorder implements RecorderLike {
  state: 'inactive' | 'recording' | 'paused' = 'inactive'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  stopCalls = 0
  start() {
    this.state = 'recording'
  }
  stop() {
    this.stopCalls += 1
    this.state = 'inactive'
  }
  chunk(text: string) {
    this.ondataavailable?.({ data: new Blob([text], { type: 'audio/webm' }) })
  }
  fireStop() {
    this.onstop?.()
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** An outbox that writes down the order of its calls. */
function recordingOutbox(inner: ReturnType<typeof createMemoryOutbox>, order: string[], failAppendAt?: number) {
  let appends = 0
  const outbox: Outbox = {
    ...inner,
    async appendChunk(id, c, at) {
      appends += 1
      if (failAppendAt !== undefined && appends >= failAppendAt) {
        order.push('append-failed')
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      }
      order.push('append')
      return inner.appendChunk(id, c, at)
    },
    async markComplete(id, opts) {
      order.push('complete')
      return inner.markComplete(id, opts)
    },
  }
  return outbox
}

function setup(over: Partial<SessionDeps> = {}) {
  let t = T0
  const events: RecorderEvent[] = []
  const memory = createMemoryOutbox(() => t)
  const stream = new FakeStream()
  const recorder = new FakeRecorder()
  const freeLock = vi.fn()
  let n = 0
  const deps: SessionDeps = {
    outbox: memory,
    userId: 'me',
    mode: 'capture',
    dispatch: (e) => events.push(e),
    getUserMedia: vi.fn(async () => stream),
    createRecorder: vi.fn(() => recorder),
    isTypeSupported: () => true,
    newClientId: () => `c${++n}`,
    now: () => t,
    holdLock: vi.fn(async () => freeLock),
    onSaved: vi.fn(),
    ...over,
  }
  return {
    deps,
    events,
    memory,
    stream,
    recorder,
    freeLock,
    advance: (ms: number) => (t += ms),
    types: () => events.map((e) => e.type),
  }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('rule 1: nothing records without a visible recorder', () => {
  it('closed while the permission prompt is open, then granted: tracks stopped, no recorder, no item', async () => {
    const gum = deferred<StreamLike>()
    const s = setup({ getUserMedia: vi.fn(() => gum.promise) })
    const session = createRecordingSession(s.deps)
    const started = session.start()
    session.end('closed')
    gum.resolve(s.stream)
    await started
    expect(s.stream.track.stopped).toBe(true)
    expect(s.deps.createRecorder).not.toHaveBeenCalled()
    expect(s.deps.holdLock).not.toHaveBeenCalled()
    expect(s.memory.snapshot()).toEqual([])
    expect(session.busy).toBe(false)
    expect(s.types()).not.toContain('granted')
  })

  it('closed while the live lock is being taken: tracks stopped, the lock freed, no item', async () => {
    const lock = deferred<(() => void) | null>()
    const freeLock = vi.fn()
    const s = setup({ holdLock: vi.fn(() => lock.promise) })
    const session = createRecordingSession(s.deps)
    const started = session.start()
    await flush()
    session.end('closed')
    lock.resolve(freeLock)
    await started
    expect(s.stream.track.stopped).toBe(true)
    expect(freeLock).toHaveBeenCalled()
    expect(s.deps.createRecorder).not.toHaveBeenCalled()
    expect(s.memory.snapshot()).toEqual([])
  })

  it('closed while the item is being created: the item is removed again, nothing records', async () => {
    const s = setup()
    const made = deferred<void>()
    const outbox: Outbox = {
      ...s.memory,
      async start(item) {
        await s.memory.start(item)
        await made.promise
      },
    }
    s.deps.outbox = outbox
    const session = createRecordingSession(s.deps)
    const started = session.start()
    await flush()
    expect(s.memory.snapshot()).toHaveLength(1)
    session.end('closed')
    made.resolve()
    await started
    expect(s.memory.snapshot()).toEqual([])
    expect(s.stream.track.stopped).toBe(true)
    expect(s.freeLock).toHaveBeenCalled()
    expect(s.deps.createRecorder).not.toHaveBeenCalled()
  })

  it('the live lock never granted: after the bound the start is abandoned, the microphone released, nothing left', async () => {
    let grant: (() => Promise<void>) | null = null
    const neverLocks = {
      request: (_n: string, _o: { mode: 'exclusive' }, cb: () => Promise<void>) => {
        grant = cb
        return new Promise<void>(() => {})
      },
      query: async () => ({ held: [] }),
    }
    const s = setup({ holdLock: (id) => holdLiveLock(id, neverLocks, 1000) })
    const session = createRecordingSession(s.deps)
    const started = session.start()
    await vi.advanceTimersByTimeAsync(999)
    expect(s.stream.track.stopped).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await started
    expect(s.stream.track.stopped).toBe(true)
    expect(s.deps.createRecorder).not.toHaveBeenCalled()
    expect(s.memory.snapshot()).toEqual([])
    expect(s.events.at(-1)).toEqual({ type: 'failed', message: LOCK_FAILED_MESSAGE })
    expect(session.busy).toBe(false)
    // Granted late: released at once (the callback's promise is already settled).
    expect(grant).not.toBeNull()
    await expect(grant!()).resolves.toBeUndefined()
  })

  it('the lock request throwing: abandoned cleanly, no unhandled rejection, microphone released', async () => {
    const s = setup({ holdLock: vi.fn(async () => Promise.reject(new LiveLockUnavailable())) })
    const session = createRecordingSession(s.deps)
    await expect(session.start()).resolves.toBeUndefined()
    expect(s.stream.track.stopped).toBe(true)
    expect(s.memory.snapshot()).toEqual([])
    expect(s.events.at(-1)).toEqual({ type: 'failed', message: LOCK_FAILED_MESSAGE })
  })

  it('a second start while the first is pending (a double tap) asks for the microphone once', async () => {
    const s = setup()
    const session = createRecordingSession(s.deps)
    const a = session.start()
    const b = session.start()
    await Promise.all([a, b])
    expect(s.deps.getUserMedia).toHaveBeenCalledTimes(1)
    expect(s.deps.createRecorder).toHaveBeenCalledTimes(1)
    session.end('closed')
  })

  it('without IndexedDB it never records into memory: it says so, and never asks for the microphone', async () => {
    const s = setup({ outbox: null })
    await createRecordingSession(s.deps).start()
    expect(s.deps.getUserMedia).not.toHaveBeenCalled()
    expect(s.types()).toEqual(['start', 'noStorage'])
  })
})

describe('a whole recording', () => {
  it('lock, then item, then recorder; Stop completes it after the final chunk; the lock is freed last', async () => {
    const s = setup()
    const order: string[] = []
    s.deps.outbox = recordingOutbox(s.memory, order)
    const session = createRecordingSession(s.deps)
    await session.start()
    expect(s.deps.holdLock).toHaveBeenCalledWith('c1')
    expect(s.memory.snapshot()[0]).toMatchObject({ clientId: 'c1', state: 'recording' })
    expect(session.live).toBe(true)

    s.advance(5000)
    s.recorder.chunk('aaaa')
    await flush()
    s.advance(2000)
    session.end('stopped')
    expect(s.recorder.stopCalls).toBe(1)
    // The browser: final chunk, then stop.
    s.recorder.chunk('bb')
    s.recorder.fireStop()
    await flush()

    expect(order).toEqual(['append', 'append', 'complete'])
    expect(s.memory.snapshot()[0]).toMatchObject({ state: 'complete', cutShort: false, chunkCount: 2, durationSec: 7 })
    expect(s.events.at(-1)).toEqual({ type: 'saved' })
    expect(s.deps.onSaved).toHaveBeenCalledWith('c1')
    expect(s.freeLock).toHaveBeenCalledTimes(1)
    expect(s.stream.track.stopped).toBe(true)
    // No longer live here: recovery may see it (it is complete, so leaves it).
    expect((await recoverInterrupted(s.memory, 'me', T0, new Set())).waiting).toEqual([])
  })
})

describe('rule 4: the tail is never left out', () => {
  it('a recorder that already stopped itself: completion waits for its late final chunk', async () => {
    const s = setup()
    const order: string[] = []
    s.deps.outbox = recordingOutbox(s.memory, order)
    const session = createRecordingSession(s.deps)
    await session.start()
    s.recorder.chunk('aaaa')
    await flush()
    // The recorder errored and went inactive on its own; its last chunk is still coming.
    s.recorder.state = 'inactive'
    s.recorder.onerror?.()
    await flush()
    expect(order).toEqual(['append'])
    await vi.advanceTimersByTimeAsync(300)
    s.recorder.chunk('late')
    s.recorder.fireStop()
    await flush()
    expect(order).toEqual(['append', 'append', 'complete'])
    expect(s.memory.snapshot()[0]).toMatchObject({ state: 'complete', cutShort: true, chunkCount: 2 })
  })

  it('a browser that never sends stop: completed after the bounded wait, flagged cut short, and a chunk after that is not written', async () => {
    const s = setup()
    const order: string[] = []
    s.deps.outbox = recordingOutbox(s.memory, order)
    const session = createRecordingSession(s.deps)
    await session.start()
    s.advance(5000)
    s.recorder.chunk('aaaa')
    await flush()
    s.advance(2000)
    session.end('stopped')
    await vi.advanceTimersByTimeAsync(FINAL_CHUNK_WAIT_MS - 1)
    expect(order).toEqual(['append'])
    await vi.advanceTimersByTimeAsync(1)
    expect(order).toEqual(['append', 'complete'])
    s.recorder.chunk('too late')
    s.recorder.fireStop()
    await flush()
    expect(order).toEqual(['append', 'complete'])
    // A plain Stop, but the tail never came: cut short, and as long as what was stored.
    expect(s.memory.snapshot()[0]).toMatchObject({ state: 'complete', chunkCount: 1, cutShort: true, durationSec: 5 })
    expect(s.events.at(-1)).toEqual({ type: 'saved', cutShort: true })
  })

  it('completed by the recorder’s own stop (the tail arrived): a plain Stop stays whole', async () => {
    const s = setup()
    const session = createRecordingSession(s.deps)
    await session.start()
    s.recorder.chunk('aaaa')
    session.end('stopped')
    s.recorder.chunk('tail')
    s.recorder.fireStop()
    await flush()
    expect(s.memory.snapshot()[0]).toMatchObject({ state: 'complete', cutShort: false, chunkCount: 2 })
    expect(s.events.at(-1)).toEqual({ type: 'saved' })
  })

  it('the track ending (a call, a lost device) ends it cut short, after the final chunk', async () => {
    const s = setup()
    const session = createRecordingSession(s.deps)
    await session.start()
    s.recorder.chunk('aaaa')
    s.stream.track.end()
    s.recorder.chunk('bb')
    s.recorder.fireStop()
    await flush()
    expect(s.memory.snapshot()[0]).toMatchObject({ state: 'complete', cutShort: true, chunkCount: 2 })
  })
})

describe('rule 3: a write the device refuses', () => {
  it('ends the recording there; what was stored is kept, complete and cut short; nothing after it is written', async () => {
    const s = setup()
    const order: string[] = []
    s.deps.outbox = recordingOutbox(s.memory, order, 2)
    const session = createRecordingSession(s.deps)
    await session.start()
    s.advance(5000)
    s.recorder.chunk('aaaa')
    await flush()
    s.advance(5000)
    s.recorder.chunk('bbbb') // the device is full
    await flush()
    expect(s.types()).toContain('deviceFull')
    expect(s.recorder.stopCalls).toBe(1)
    s.recorder.chunk('cccc') // the recorder's final chunk: never written after a gap
    s.recorder.fireStop()
    await flush()
    expect(order).toEqual(['append', 'append-failed', 'complete'])
    expect(s.memory.snapshot()[0]).toMatchObject({ state: 'complete', cutShort: true, chunkCount: 1, durationSec: 5 })
    expect(s.events.at(-1)).toEqual({ type: 'saved', deviceFull: true, keptSec: 5 })
    expect(await (await s.memory.readBlob('c1'))?.text()).toBe('aaaa')
  })

  it('the first write refused: no "Saved"; the empty item is removed and the sheet says nothing was kept', async () => {
    const s = setup()
    s.deps.outbox = recordingOutbox(s.memory, [], 1)
    const session = createRecordingSession(s.deps)
    await session.start()
    s.recorder.chunk('aaaa')
    await flush()
    s.recorder.fireStop()
    await flush()
    expect(s.types()).not.toContain('saved')
    expect(s.events.at(-1)).toMatchObject({ type: 'failed' })
    expect(s.memory.snapshot()).toEqual([])
  })
})

describe('rule 5: read back before saying "Saved"', () => {
  it('no audio at all: a failure sentence, not "Saved", and no empty item left', async () => {
    const s = setup()
    const session = createRecordingSession(s.deps)
    await session.start()
    session.end('stopped')
    s.recorder.fireStop()
    await flush()
    expect(s.events.at(-1)).toEqual({ type: 'failed', message: NOTHING_RECORDED_MESSAGE })
    expect(s.memory.snapshot()).toEqual([])
  })

  it('completed by another tab meanwhile: says so', async () => {
    const s = setup()
    const session = createRecordingSession(s.deps)
    await session.start()
    s.recorder.chunk('aaaa')
    await flush()
    await s.memory.markComplete('c1', { cutShort: true })
    session.end('stopped')
    s.recorder.fireStop()
    await flush()
    expect(s.events.at(-1)).toEqual({ type: 'failed', message: FINISHED_ELSEWHERE_MESSAGE })
  })

  it('gone (sent or removed from another tab): says so', async () => {
    const s = setup()
    const session = createRecordingSession(s.deps)
    await session.start()
    s.recorder.chunk('aaaa')
    await flush()
    await s.memory.remove('c1')
    session.end('stopped')
    s.recorder.fireStop()
    await flush()
    expect(s.events.at(-1)).toEqual({ type: 'failed', message: GONE_MESSAGE })
    expect(s.freeLock).toHaveBeenCalled()
  })
})
