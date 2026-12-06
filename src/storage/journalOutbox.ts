/**
 * storage/journalOutbox.ts
 *
 * Where a voice recording lives on the device until the server has it.
 *
 * The rule under all of it (docs/data-safety.md, "worked minutes are sacred",
 * applied to spoken minutes): a recording, once started, is never lost. So:
 *
 * 1. The item is created before the recorder starts, and every 5-second chunk
 *    is appended the moment it arrives. A killed tab costs at most the last
 *    chunk.
 * 2. An item still `recording` whose tab is gone (no tab holds its Web Lock,
 *    or, without Web Locks, untouched for `STALE_RECORDING_MS`) becomes
 *    `complete` and `cutShort` if it holds any audio, and is removed if it
 *    holds none. A live recording is never touched, however long it stalls.
 * 3. The uploader sends `complete` items of the current user only, oldest
 *    first, one at a time: upload URL → POST → `createVoiceEntry` → remove.
 *    Any failure leaves the item where it was, with `lastError`. A
 *    `journalPermanent` refusal marks it `refused`, and a refused item is
 *    never sent again: it waits for the user to save the file or remove it.
 * 4. Signing out deletes nothing. Items carry their `userId`; another
 *    account's items are neither listed nor sent, and the signed-in account
 *    is checked again before every server call for an item.
 *
 * Two implementations behind one interface: IndexedDB (the real one, and the
 * only one a real recording uses) and in-memory (tests and the dev harness).
 * Chunks are stored one record each,
 * as an ArrayBuffer (older iOS Safari stored Blobs in IndexedDB unreliably),
 * and an append never rewrites the chunks before it.
 *
 * Nothing here logs audio, text or a server's response body.
 */

import type { JournalMode } from '../domain/journalModes'

export const OUTBOX_DB_NAME = 'deepblock_journal_outbox_v1'

export type OutboxState = 'recording' | 'complete' | 'refused'

export interface NewOutboxItem {
  clientId: string
  userId: string
  mode: JournalMode
  /** The local ISO day the recording started on. */
  date: string
  /** Epoch ms the recording started. */
  recordedAt: number
  mimeType: string
}

export interface OutboxItem extends NewOutboxItem {
  /** How many chunks are stored; the chunks themselves come back through `readBlob`. */
  chunkCount: number
  sizeBytes: number
  durationSec: number
  state: OutboxState
  cutShort: boolean
  /** The last thing that went wrong sending it, as a sentence. */
  lastError?: string
  /** Epoch ms of the last write, so a recording live in another tab is not taken for a dead one. */
  updatedAt: number
}

export interface Outbox {
  start(item: NewOutboxItem): Promise<void>
  /** Appends one chunk and moves `durationSec` forward. */
  appendChunk(clientId: string, chunk: Blob, durationSec: number): Promise<void>
  markComplete(clientId: string, opts: { cutShort: boolean; durationSec?: number }): Promise<void>
  markRefused(clientId: string, reason: string): Promise<void>
  /** Records (or, with undefined, clears) why the last send failed. */
  setError(clientId: string, message: string | undefined): Promise<void>
  /** One user's items, oldest first. */
  list(userId: string): Promise<OutboxItem[]>
  get(clientId: string): Promise<OutboxItem | null>
  /** The whole recording as one Blob of its own type, or null when the item is gone. */
  readBlob(clientId: string): Promise<Blob | null>
  remove(clientId: string): Promise<void>
  /** Called after every change, so every screen showing the outbox stays current. */
  subscribe(listener: () => void): () => void
}

function byRecordedAt(a: OutboxItem, b: OutboxItem): number {
  return a.recordedAt - b.recordedAt
}

class Listeners {
  private set = new Set<() => void>()
  add(listener: () => void): () => void {
    this.set.add(listener)
    return () => this.set.delete(listener)
  }
  emit(): void {
    for (const l of Array.from(this.set)) {
      try {
        l()
      } catch {
        // A listener's failure is not the outbox's.
      }
    }
  }
}

// ── In memory ────────────────────────────────────────────────────────────────

export function createMemoryOutbox(now: () => number = Date.now): Outbox & { snapshot(): OutboxItem[] } {
  const items = new Map<string, { item: OutboxItem; chunks: Blob[] }>()
  const listeners = new Listeners()
  const patch = (clientId: string, change: (item: OutboxItem) => OutboxItem) => {
    const entry = items.get(clientId)
    if (!entry) return
    entry.item = { ...change(entry.item), updatedAt: now() }
    listeners.emit()
  }
  return {
    async start(item) {
      items.set(item.clientId, {
        item: { ...item, chunkCount: 0, sizeBytes: 0, durationSec: 0, state: 'recording', cutShort: false, updatedAt: now() },
        chunks: [],
      })
      listeners.emit()
    },
    async appendChunk(clientId, chunk, durationSec) {
      const entry = items.get(clientId)
      if (!entry) return
      entry.chunks.push(chunk)
      patch(clientId, (i) => ({
        ...i,
        chunkCount: i.chunkCount + 1,
        sizeBytes: i.sizeBytes + chunk.size,
        durationSec: Math.max(i.durationSec, durationSec),
      }))
    },
    async markComplete(clientId, { cutShort, durationSec }) {
      patch(clientId, (i) => ({ ...i, state: 'complete', cutShort, durationSec: Math.max(i.durationSec, durationSec ?? 0) }))
    },
    async markRefused(clientId, reason) {
      patch(clientId, (i) => ({ ...i, state: 'refused', lastError: reason }))
    },
    async setError(clientId, message) {
      patch(clientId, (i) => {
        const next = { ...i }
        if (message === undefined) delete next.lastError
        else next.lastError = message
        return next
      })
    },
    async list(userId) {
      return Array.from(items.values(), (e) => ({ ...e.item }))
        .filter((i) => i.userId === userId)
        .sort(byRecordedAt)
    },
    async get(clientId) {
      const entry = items.get(clientId)
      return entry ? { ...entry.item } : null
    },
    async readBlob(clientId) {
      const entry = items.get(clientId)
      return entry ? new Blob(entry.chunks, { type: entry.item.mimeType }) : null
    },
    async remove(clientId) {
      if (items.delete(clientId)) listeners.emit()
    },
    subscribe(listener) {
      return listeners.add(listener)
    },
    snapshot() {
      return Array.from(items.values(), (e) => ({ ...e.item })).sort(byRecordedAt)
    },
  }
}

// ── IndexedDB ────────────────────────────────────────────────────────────────

const ITEMS = 'items'
const CHUNKS = 'chunks'

interface ChunkRecord {
  clientId: string
  seq: number
  data: ArrayBuffer
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

function chunkRange(clientId: string): IDBKeyRange {
  return IDBKeyRange.bound([clientId, 0], [clientId, Number.MAX_SAFE_INTEGER])
}

function openDb(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(ITEMS)) {
        db.createObjectStore(ITEMS, { keyPath: 'clientId' }).createIndex('userId', 'userId')
      }
      if (!db.objectStoreNames.contains(CHUNKS)) {
        db.createObjectStore(CHUNKS, { keyPath: ['clientId', 'seq'] })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Could not open the journal outbox'))
    req.onblocked = () => reject(new Error('The journal outbox is busy in another tab'))
  })
}

export function createIndexedDbOutbox(factory: IDBFactory = indexedDB, now: () => number = Date.now, name: string = OUTBOX_DB_NAME): Outbox {
  let dbPromise: Promise<IDBDatabase> | null = null
  const db = () => {
    if (!dbPromise) {
      dbPromise = openDb(factory, name).catch((e) => {
        dbPromise = null
        throw e
      })
    }
    return dbPromise
  }
  const listeners = new Listeners()

  async function patch(clientId: string, change: (item: OutboxItem) => OutboxItem): Promise<void> {
    const tx = (await db()).transaction(ITEMS, 'readwrite')
    const store = tx.objectStore(ITEMS)
    const item = await request(store.get(clientId) as IDBRequest<OutboxItem | undefined>)
    if (item) store.put({ ...change(item), updatedAt: now() })
    await done(tx)
    if (item) listeners.emit()
  }

  return {
    async start(item) {
      const tx = (await db()).transaction(ITEMS, 'readwrite')
      const record: OutboxItem = { ...item, chunkCount: 0, sizeBytes: 0, durationSec: 0, state: 'recording', cutShort: false, updatedAt: now() }
      tx.objectStore(ITEMS).put(record)
      await done(tx)
      listeners.emit()
    },
    async appendChunk(clientId, chunk, durationSec) {
      // Read the bytes before the transaction opens: awaiting inside one commits it.
      const data = await chunk.arrayBuffer()
      const tx = (await db()).transaction([ITEMS, CHUNKS], 'readwrite')
      const items = tx.objectStore(ITEMS)
      const item = await request(items.get(clientId) as IDBRequest<OutboxItem | undefined>)
      if (item) {
        const record: ChunkRecord = { clientId, seq: item.chunkCount, data }
        tx.objectStore(CHUNKS).put(record)
        items.put({
          ...item,
          chunkCount: item.chunkCount + 1,
          sizeBytes: item.sizeBytes + data.byteLength,
          durationSec: Math.max(item.durationSec, durationSec),
          updatedAt: now(),
        })
      }
      await done(tx)
      if (item) listeners.emit()
    },
    async markComplete(clientId, { cutShort, durationSec }) {
      await patch(clientId, (i) => ({ ...i, state: 'complete', cutShort, durationSec: Math.max(i.durationSec, durationSec ?? 0) }))
    },
    async markRefused(clientId, reason) {
      await patch(clientId, (i) => ({ ...i, state: 'refused', lastError: reason }))
    },
    async setError(clientId, message) {
      await patch(clientId, (i) => {
        const next = { ...i }
        if (message === undefined) delete next.lastError
        else next.lastError = message
        return next
      })
    },
    async list(userId) {
      const tx = (await db()).transaction(ITEMS, 'readonly')
      const all = await request(tx.objectStore(ITEMS).index('userId').getAll(userId) as IDBRequest<OutboxItem[]>)
      return all.sort(byRecordedAt)
    },
    async get(clientId) {
      const tx = (await db()).transaction(ITEMS, 'readonly')
      return (await request(tx.objectStore(ITEMS).get(clientId) as IDBRequest<OutboxItem | undefined>)) ?? null
    },
    async readBlob(clientId) {
      const tx = (await db()).transaction([ITEMS, CHUNKS], 'readonly')
      const item = await request(tx.objectStore(ITEMS).get(clientId) as IDBRequest<OutboxItem | undefined>)
      if (!item) return null
      const chunks = await request(tx.objectStore(CHUNKS).getAll(chunkRange(clientId)) as IDBRequest<ChunkRecord[]>)
      chunks.sort((a, b) => a.seq - b.seq)
      return new Blob(
        chunks.map((c) => c.data),
        { type: item.mimeType },
      )
    },
    async remove(clientId) {
      const tx = (await db()).transaction([ITEMS, CHUNKS], 'readwrite')
      tx.objectStore(ITEMS).delete(clientId)
      tx.objectStore(CHUNKS).delete(chunkRange(clientId))
      await done(tx)
      listeners.emit()
    },
    subscribe(listener) {
      return listeners.add(listener)
    },
  }
}

let shared: Outbox | null = null

/**
 * The device's outbox, on IndexedDB. Null where the browser has no IndexedDB:
 * a recording is never kept in memory only, where a closed tab would lose it.
 */
export function deviceOutbox(): Outbox | null {
  if (!shared && typeof indexedDB !== 'undefined') shared = createIndexedDbOutbox(indexedDB)
  return shared
}

// ── Who is recording (pure over the interface, so tests drive them) ─────────

/**
 * Without Web Locks: a `recording` item untouched this long is taken for one
 * whose tab died. A stalled live tab (a slept laptop) can outlast it, which
 * is why the lock below comes first wherever the browser has it.
 */
export const STALE_RECORDING_MS = 15_000

/** Client ids recording in this tab right now; never recovered from under it. */
const liveHere = new Set<string>()
export function markLive(clientId: string, live: boolean): void {
  if (live) liveHere.add(clientId)
  else liveHere.delete(clientId)
}

const LOCK_PREFIX = 'deepblock-journal-recording:'

interface LockManagerLike {
  request(name: string, options: { mode: 'exclusive' }, callback: () => Promise<void>): Promise<unknown>
  query(): Promise<{ held?: { name?: string }[] }>
}

function lockManager(): LockManagerLike | null {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManagerLike }) : undefined
  return nav?.locks && typeof nav.locks.request === 'function' && typeof nav.locks.query === 'function' ? nav.locks : null
}

/** How long a recording waits for its live lock before giving up the start. */
export const LOCK_WAIT_MS = 1500

export class LiveLockUnavailable extends Error {
  constructor() {
    super('The recording lock could not be taken')
    this.name = 'LiveLockUnavailable'
  }
}

/**
 * Holds a Web Lock named after the recording for as long as this tab records
 * it, however long the tab stalls; the browser frees it when the tab dies.
 *
 * Resolves once the lock is held, to the function that frees it, or to null
 * where the browser has no Web Locks (the time rule is then the only guard).
 * Rejects with `LiveLockUnavailable` when the request fails or has not been
 * granted within `waitMs`: the caller abandons the start, because with Web
 * Locks present an unlocked item would be taken for a dead one. A lock
 * granted after that is released at once.
 */
export function holdLiveLock(
  clientId: string,
  locks: LockManagerLike | null = lockManager(),
  waitMs: number = LOCK_WAIT_MS,
): Promise<(() => void) | null> {
  if (!locks) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    let settled = false
    let free!: () => void
    const held = new Promise<void>((r) => {
      free = r
    })
    const giveUp = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new LiveLockUnavailable())
    }
    const timer = setTimeout(giveUp, waitMs)
    let request: Promise<unknown>
    try {
      request = locks.request(LOCK_PREFIX + clientId, { mode: 'exclusive' }, () => {
        // Granted after the caller gave up: let it go at once.
        if (settled) return Promise.resolve()
        settled = true
        clearTimeout(timer)
        resolve(free)
        return held
      })
    } catch {
      giveUp()
      return
    }
    request.catch(giveUp)
  })
}

/** The recordings some tab of this browser holds live right now, or null without Web Locks. */
export async function heldLiveIds(locks: LockManagerLike | null = lockManager()): Promise<Set<string> | null> {
  if (!locks) return null
  try {
    const { held = [] } = await locks.query()
    const ids = new Set<string>()
    for (const lock of held) {
      if (lock.name?.startsWith(LOCK_PREFIX)) ids.add(lock.name.slice(LOCK_PREFIX.length))
    }
    return ids
  } catch {
    return null
  }
}

export interface RecoveryResult {
  completed: string[]
  removed: string[]
  /** Still `recording` and left alone (live somewhere, or not yet stale): look again later. */
  waiting: string[]
}

/**
 * Rule 2. A recording whose tab was killed: kept, as complete and cut short,
 * if it holds any audio; removed if it holds none.
 *
 * Live means: recording in this tab, or (with Web Locks, `held` is a set)
 * its lock is held by any tab, however old its last write. Without Web Locks
 * (`held` is null) an item written to in the last `STALE_RECORDING_MS` is
 * taken for live.
 */
export async function recoverInterrupted(
  outbox: Outbox,
  userId: string,
  now: number = Date.now(),
  readHeld: Set<string> | null | (() => Promise<Set<string> | null>) = null,
): Promise<RecoveryResult> {
  const result: RecoveryResult = { completed: [], removed: [], waiting: [] }
  // The items first, the held locks second. A recording takes its lock before
  // its item exists, so any item in this list already holds its lock when the
  // locks are read: a recording that starts in between is never seen unheld.
  const items = await outbox.list(userId)
  const held = typeof readHeld === 'function' ? await readHeld() : readHeld
  for (const item of items) {
    if (item.state !== 'recording') continue
    const live = liveHere.has(item.clientId) || (held ? held.has(item.clientId) : now - item.updatedAt < STALE_RECORDING_MS)
    if (live) {
      result.waiting.push(item.clientId)
      continue
    }
    if (item.chunkCount > 0) {
      await outbox.markComplete(item.clientId, { cutShort: true })
      result.completed.push(item.clientId)
    } else {
      await outbox.remove(item.clientId)
      result.removed.push(item.clientId)
    }
  }
  return result
}

export interface CreateVoiceEntryArgs {
  clientId: string
  storageId: string
  durationSec: number
  mode: JournalMode
  date: string
  recordedAt: number
  cutShort?: boolean
}

/** A refusal `createVoiceEntry` returned instead of throwing (contract, Amendment 1), or null. */
export function returnedRefusal(result: unknown): { code: string; message: string } | null {
  if (!result || typeof result !== 'object' || (result as { refused?: unknown }).refused !== true) return null
  const { code, message } = result as { code?: unknown; message?: unknown }
  return {
    code: typeof code === 'string' ? code : 'journal',
    message: typeof message === 'string' ? message : 'The recording was refused.',
  }
}

/**
 * Refusals that would hit every item, so the pass ends on them instead of
 * trying the rest: signed out, not on the list, the held-entry cap.
 */
const PASS_ENDING = /Not authenticated|journal isn['’]t open for this account|Too many recordings are waiting/i

export function messageEndsPass(message: string): boolean {
  return PASS_ENDING.test(message)
}

export interface UploadDeps {
  /** Who is signed in right now, as the app last rendered it. Checked before every server call for an item. */
  currentUserId(): string | null
  /**
   * Who the server says the caller is, asked fresh on the token in use at this
   * moment. Asked right before `createVoiceEntry`, the call that files the
   * item: another tab can switch the shared token before this tab re-renders.
   */
  serverUserId(): Promise<string | null>
  generateUploadUrl(): Promise<string>
  /** POSTs the file with the item's stored `audio/*` Content-Type; resolves to the storage id. */
  postAudio(url: string, blob: Blob, contentType: string): Promise<string>
  createVoiceEntry(args: CreateVoiceEntryArgs): Promise<unknown>
  /** `journal`, `journalPermanent`, or null for anything else (a network failure). */
  errorCode(err: unknown): string | null
  errorMessage(err: unknown): string
  /** True for a failure that will hit every item too (offline, signed out). */
  errorEndsPass(err: unknown): boolean
}

export interface UploadResult {
  uploaded: string[]
  refused: string[]
  /** Failed on their own (a POST that failed, a validation refusal): `lastError` set, the pass went on. */
  failed: string[]
  /**
   * Why the pass stopped early, if it did. The item is still in the outbox.
   * `code: "accountChanged"`: the signed-in account is not the item's, and
   * the item was left exactly as it was.
   */
  stopped: { clientId: string; code: string | null; message: string } | null
}

export const ACCOUNT_CHANGED = 'accountChanged'

/** The server's `durationSec`: whole seconds, 1 to 600. */
export function claimedDuration(durationSec: number): number {
  return Math.min(600, Math.max(1, Math.round(durationSec)))
}

/**
 * Rule 3. Sends this user's complete items, oldest first, one at a time.
 *
 * - Before every server call for an item, the signed-in account must still be
 *   the item's; and right before `createVoiceEntry`, the server itself is
 *   asked who the caller is. If either says otherwise, the pass ends and the
 *   item is left untouched: a recording is only ever filed under the account
 *   that made it.
 * - An item is removed only once `createVoiceEntry` has resolved.
 * - A permanent refusal marks it `refused` and the pass goes on.
 * - A failure of this item alone (a POST that failed, a validation refusal)
 *   records `lastError` and the pass goes on to the next item.
 * - A failure that will hit every item (offline, signed out, not on the list,
 *   the held-entry cap) records `lastError` and ends the pass.
 *
 * Only `complete` items are read: an item whose completion is still pending
 * is `recording`, so its audio is never read half-written.
 */
export async function uploadOutbox(outbox: Outbox, userId: string, deps: UploadDeps): Promise<UploadResult> {
  const result: UploadResult = { uploaded: [], refused: [], failed: [], stopped: null }
  const sameAccount = (item: OutboxItem) => {
    if (deps.currentUserId() === item.userId) return true
    result.stopped = { clientId: item.clientId, code: ACCOUNT_CHANGED, message: 'Signed in as someone else; sending stopped.' }
    return false
  }
  if (deps.currentUserId() !== userId) return result
  const pending = (await outbox.list(userId)).filter((i) => i.state === 'complete')
  for (const item of pending) {
    const blob = await outbox.readBlob(item.clientId)
    if (!blob) continue
    if (blob.size === 0) {
      // Stopped before the recorder handed over a single byte: nothing to keep.
      await outbox.remove(item.clientId)
      continue
    }
    let refusal: { code: string; message: string; endsPass: boolean } | null = null
    try {
      if (!sameAccount(item)) return result
      const url = await deps.generateUploadUrl()
      if (!sameAccount(item)) return result
      // The stored type, never the blob's: a blob rebuilt from chunks may have lost it.
      const storageId = await deps.postAudio(url, blob, item.mimeType)
      if (!sameAccount(item)) return result
      // The server's own answer on the token this call will carry, not a rendered one.
      if ((await deps.serverUserId()) !== item.userId) {
        result.stopped = { clientId: item.clientId, code: ACCOUNT_CHANGED, message: 'Signed in as someone else; sending stopped.' }
        return result
      }
      const created = await deps.createVoiceEntry({
        clientId: item.clientId,
        storageId,
        durationSec: claimedDuration(item.durationSec),
        mode: item.mode,
        date: item.date,
        recordedAt: item.recordedAt,
        ...(item.cutShort ? { cutShort: true } : {}),
      })
      // Contract amendment 1: refusals that delete the file are returned, not thrown.
      const returned = returnedRefusal(created)
      // A returned `journal` refusal is the held-entry cap: it holds for every item.
      if (returned) refusal = { ...returned, endsPass: returned.code === 'journal' || messageEndsPass(returned.message) }
    } catch (err) {
      const message = deps.errorMessage(err)
      refusal = { code: deps.errorCode(err) ?? '', message, endsPass: deps.errorEndsPass(err) || messageEndsPass(message) }
    }
    if (refusal) {
      if (refusal.code === 'journalPermanent') {
        await outbox.markRefused(item.clientId, refusal.message)
        result.refused.push(item.clientId)
        continue
      }
      await outbox.setError(item.clientId, refusal.message)
      if (refusal.endsPass) {
        result.stopped = { clientId: item.clientId, code: refusal.code || null, message: refusal.message }
        return result
      }
      result.failed.push(item.clientId)
      continue
    }
    await outbox.remove(item.clientId)
    result.uploaded.push(item.clientId)
  }
  return result
}

/** Turns a POST to a Convex upload URL into the storage id it returns. Every failure is a sentence. */
export async function postToUploadUrl(url: string, blob: Blob, contentType: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': contentType }, body: blob })
  if (!res.ok) throw new Error(`The upload failed (${res.status}). It will be tried again.`)
  let body: { storageId?: unknown } | null = null
  try {
    body = (await res.json()) as { storageId?: unknown }
  } catch {
    body = null
  }
  if (!body || typeof body.storageId !== 'string') throw new Error('The upload did not return a file id. It will be tried again.')
  return body.storageId
}
