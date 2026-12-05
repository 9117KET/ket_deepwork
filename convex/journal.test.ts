/**
 * convex/journal.test.ts
 *
 * The voice journal end to end against a mocked `fetch`: who may call it,
 * whose entries each caller reaches, the upload checks, the daily allowance,
 * the transcription action with its retries, and that nothing from the
 * journal leaks into a challenge or admin read. No test reaches Cloudflare:
 * `fetch` throws unless a test stubs it.
 * Run with: npm run test:convex
 */
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ConvexError } from 'convex/values'
import schema from './schema'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import * as journalModule from './journal'
import type { CreateVoiceResult } from './journal'
import * as journalInternalModule from './journalInternal'
import * as journalTranscribeModule from './journalTranscribe'
import { emptySummary } from './_shared/challengeValidators'
import {
  DAILY_ALLOWANCE_SEC,
  FLOOR_BYTES_PER_SEC,
  MAX_HELD_ENTRIES,
  MAX_TRANSCRIBING_ENTRIES,
  STALE_TRANSCRIBING_MS,
  TRANSCRIBE_MAX_BYTES,
  UPLOAD_CEILING_BYTES,
} from './_shared/journalRules'

const modules = import.meta.glob('./**/*.*s')

type T = ReturnType<typeof convexTest>

const NOON = Date.UTC(2026, 11, 5, 12, 0, 0)
const TODAY = '2026-12-05'
const KIN = 'kin@example.com'
const SAM = 'sam@example.com'
const PAT = 'pat@example.com'
const CF_URL = 'https://api.cloudflare.com/client/v4/accounts/test-account/ai/run/@cf/openai/whisper-large-v3-turbo'

const NOT_OPEN = "The journal isn't open for this account yet"
const NOT_YOURS = 'Not one of your entries'
const NOT_AGAIN = "This entry can't be transcribed again yet"

// ── fetch mock ──────────────────────────────────────────────────────────────

let fetchCalls: Array<{ url: string; init?: RequestInit }>

function stubTranscriber(respond: () => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init })
      return respond()
    }),
  )
}

const ok = (text: string, duration?: number) => () =>
  new Response(
    JSON.stringify({
      success: true,
      errors: [],
      messages: [],
      result: { text, word_count: text.split(' ').length, ...(duration !== undefined ? { transcription_info: { duration } } : {}) },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
const serverError = () => () => new Response('{"success":false}', { status: 500 })

beforeEach(() => {
  vi.useFakeTimers({ now: NOON })
  process.env.JOURNAL_EMAILS = `${KIN}, ${SAM}`
  process.env.CLOUDFLARE_ACCOUNT_ID = 'test-account'
  process.env.CLOUDFLARE_AI_TOKEN = 'test-token'
  delete process.env.ADMIN_EMAILS
  fetchCalls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('fetch is not stubbed in this test')
    }),
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete process.env.JOURNAL_EMAILS
  delete process.env.CLOUDFLARE_ACCOUNT_ID
  delete process.env.CLOUDFLARE_AI_TOKEN
  delete process.env.ADMIN_EMAILS
})

// ── helpers ─────────────────────────────────────────────────────────────────

async function signUp(t: T, email: string) {
  const id = await t.run(async (ctx) => ctx.db.insert('users', { email }))
  return { id: id as string, as: t.withIdentity({ subject: `${id}|s1` }) }
}
type User = Awaited<ReturnType<typeof signUp>>

/**
 * A stored file as an upload would leave it. convex-test records no content
 * type and the real size of the blob, so both are set on the `_storage` row;
 * that is how a 9 MB or 26 MB file is arranged without allocating it.
 */
async function upload(t: T, opts: { type?: string; size?: number } = {}): Promise<Id<'_storage'>> {
  const id = await t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])])))
  await t.run(async (ctx) => {
    const patch: Record<string, unknown> = { contentType: opts.type ?? 'audio/webm' }
    if (opts.size !== undefined) patch.size = opts.size
    // `_storage` is a system table; the one-argument patch reaches it in convex-test.
    await (ctx.db as unknown as { patch: (id: string, v: Record<string, unknown>) => Promise<void> }).patch(id, patch)
  })
  return id
}

async function fileExists(t: T, id: Id<'_storage'>): Promise<boolean> {
  return (await t.run(async (ctx) => ctx.db.system.get('_storage', id))) !== null
}

async function entries(t: T) {
  return await t.run(async (ctx) => ctx.db.query('journalEntries').collect())
}

async function usage(t: T, userId: string, day = TODAY): Promise<number> {
  const rows = await t.run(async (ctx) => ctx.db.query('journalUsage').collect())
  const mine = rows.filter((r) => r.userId === userId && r.day === day)
  expect(mine.length).toBeLessThanOrEqual(1)
  return mine[0]?.seconds ?? 0
}

function voiceArgs(storageId: Id<'_storage'>, over: Partial<{ clientId: string; durationSec: number; mode: string; cutShort: boolean }> = {}) {
  return { clientId: 'rec-1', storageId, durationSec: 30, mode: 'capture', date: TODAY, recordedAt: NOON - 60_000, ...over }
}

/** The entry branch of a `createVoiceEntry` result; fails the test on a returned refusal. */
function made(r: CreateVoiceResult): { entryId: Id<'journalEntries'>; status: 'transcribing' | 'held' | 'ready' | 'failed' } {
  if ('refused' in r) throw new Error(`unexpected refusal: ${r.message}`)
  return r
}

async function refusal(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(ConvexError)
    return (e as ConvexError<{ code: string; message: string }>).data
  }
  throw new Error('expected a refusal')
}

async function runScheduled(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers)
}

/** A row written straight into the table, for states the public path takes time to reach. */
async function insertEntry(t: T, userId: string, over: Record<string, unknown> = {}): Promise<Id<'journalEntries'>> {
  return await t.run(async (ctx) =>
    ctx.db.insert('journalEntries', {
      userId,
      clientId: `seed-${Math.random().toString(36).slice(2)}`,
      date: TODAY,
      recordedAt: NOON,
      mode: 'capture',
      source: 'typed',
      status: 'ready',
      text: 'seeded',
      attempts: 0,
      updatedAt: NOON,
      ...over,
    }),
  )
}

/** Every public function but `access`, called by `who` against `entryId` and `storageId`. */
function everyGatedCall(who: User['as'] | T, entryId: Id<'journalEntries'>, storageId: Id<'_storage'>) {
  return {
    list: () => who.query(api.journal.list, { paginationOpts: { numItems: 10, cursor: null } }),
    generateUploadUrl: () => who.mutation(api.journal.generateUploadUrl, {}),
    createVoiceEntry: () => who.mutation(api.journal.createVoiceEntry, voiceArgs(storageId, { clientId: 'gate' })),
    createTypedEntry: () =>
      who.mutation(api.journal.createTypedEntry, { clientId: 'gate-typed', text: 'hello', mode: 'capture', date: TODAY, recordedAt: NOON }),
    updateText: () => who.mutation(api.journal.updateText, { entryId, text: 'changed' }),
    remove: () => who.mutation(api.journal.remove, { entryId }),
    retryTranscription: () => who.mutation(api.journal.retryTranscription, { entryId }),
  }
}

// ── who may call ────────────────────────────────────────────────────────────

describe('signed out', () => {
  test('every function but access throws "Not authenticated" and writes nothing', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const entryId = await insertEntry(t, kin.id, { status: 'failed', source: 'voice', text: '' })
    const storageId = await upload(t)
    const before = JSON.stringify(await entries(t))

    for (const [name, call] of Object.entries(everyGatedCall(t, entryId, storageId))) {
      await expect(call(), name).rejects.toThrow('Not authenticated')
    }
    expect(await t.query(api.journal.access, {})).toEqual({ allowed: false, secondsLeftToday: 0 })
    expect(JSON.stringify(await entries(t))).toBe(before)
    expect(await fileExists(t, storageId)).toBe(true)
    expect(fetchCalls).toHaveLength(0)
  })
})

describe('signed in but not on the list', () => {
  async function expectClosed(t: T, user: User) {
    const owner = await signUp(t, `owner-${Math.random().toString(36).slice(2)}@example.com`)
    const entryId = await insertEntry(t, owner.id, { status: 'failed', source: 'voice', text: '' })
    const storageId = await upload(t)
    const before = JSON.stringify(await entries(t))
    for (const [name, call] of Object.entries(everyGatedCall(user.as, entryId, storageId))) {
      const data = await refusal(call())
      expect(data, name).toEqual({ code: 'journal', message: NOT_OPEN })
    }
    expect(await user.as.query(api.journal.access, {})).toEqual({ allowed: false, secondsLeftToday: 0 })
    expect(JSON.stringify(await entries(t))).toBe(before)
    expect(await fileExists(t, storageId)).toBe(true)
    const usageRows = await t.run(async (ctx) => ctx.db.query('journalUsage').collect())
    expect(usageRows).toHaveLength(0)
  }

  test('an account that is not listed is refused everywhere, gets no upload URL and writes nothing', async () => {
    const t = convexTest(schema, modules)
    await expectClosed(t, await signUp(t, PAT))
  })

  test('with JOURNAL_EMAILS unset, nobody is in, not even the owner', async () => {
    const t = convexTest(schema, modules)
    delete process.env.JOURNAL_EMAILS
    await expectClosed(t, await signUp(t, KIN))
  })

  test('an address that differs only by case or a leading space is another account', async () => {
    const t = convexTest(schema, modules)
    await expectClosed(t, await signUp(t, 'Kin@example.com'))
    await expectClosed(t, await signUp(t, ` ${KIN}`))
  })

  test('a listed account is let in and sees the whole allowance', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    expect(await kin.as.query(api.journal.access, {})).toEqual({ allowed: true, secondsLeftToday: DAILY_ALLOWANCE_SEC })
    expect(typeof (await kin.as.mutation(api.journal.generateUploadUrl, {}))).toBe('string')
  })
})

describe('two listed users', () => {
  test("B cannot edit, retry or delete A's entry, and B's list holds none of A's", async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const sam = await signUp(t, SAM)
    const audio = await upload(t)
    const kinEntry = await insertEntry(t, kin.id, { status: 'failed', source: 'voice', text: 'Kin private words', audioId: audio })
    await sam.as.mutation(api.journal.createTypedEntry, { clientId: 'sam-1', text: 'Sam words', mode: 'work', date: TODAY, recordedAt: NOON })
    const before = await t.run(async (ctx) => ctx.db.get(kinEntry))

    for (const call of [
      () => sam.as.mutation(api.journal.updateText, { entryId: kinEntry, text: 'overwritten' }),
      () => sam.as.mutation(api.journal.retryTranscription, { entryId: kinEntry }),
      () => sam.as.mutation(api.journal.remove, { entryId: kinEntry }),
    ]) {
      expect(await refusal(call())).toEqual({ code: 'journal', message: NOT_YOURS })
    }
    expect(await t.run(async (ctx) => ctx.db.get(kinEntry))).toEqual(before)
    expect(await fileExists(t, audio)).toBe(true)
    expect(fetchCalls).toHaveLength(0)

    const samList = await sam.as.query(api.journal.list, { paginationOpts: { numItems: 50, cursor: null } })
    expect(samList.page.map((e) => e.text)).toEqual(['Sam words'])
    expect(JSON.stringify(samList)).not.toContain('Kin private words')
    const kinList = await kin.as.query(api.journal.list, { paginationOpts: { numItems: 50, cursor: null } })
    expect(kinList.page.map((e) => e._id)).toEqual([kinEntry])
  })

  test('an id that no longer exists gets the same answer as someone else\'s', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const gone = await insertEntry(t, kin.id)
    await t.run(async (ctx) => ctx.db.delete(gone))
    expect(await refusal(kin.as.mutation(api.journal.remove, { entryId: gone }))).toEqual({ code: 'journal', message: NOT_YOURS })
  })
})

// ── the voice path ──────────────────────────────────────────────────────────

describe('createVoiceEntry and the transcriber', () => {
  test('happy path: transcribing, then ready with the text, the audio gone, one well-formed call', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(ok('  I walked and thought about the plan.  ', 31.5))
    const audio = await upload(t)
    const bytes = Uint8Array.from(
      await t.run(async (ctx) => Array.from(new Uint8Array(await (await ctx.storage.get(audio))!.arrayBuffer()))),
    )

    const created = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio, { cutShort: true })))
    expect(created.status).toBe('transcribing')
    expect(await usage(t, kin.id)).toBe(30)

    await runScheduled(t)

    const { page } = await kin.as.query(api.journal.list, { paginationOpts: { numItems: 10, cursor: null } })
    expect(page).toHaveLength(1)
    expect(page[0]).toMatchObject({
      _id: created.entryId,
      status: 'ready',
      text: 'I walked and thought about the plan.',
      hasAudio: false,
      source: 'voice',
      cutShort: true,
      durationSec: 32,
    })
    expect(await fileExists(t, audio)).toBe(false)
    // Usage is corrected from the claimed 30 s to the reported 32 s.
    expect(await usage(t, kin.id)).toBe(32)

    expect(fetchCalls).toHaveLength(1)
    const call = fetchCalls[0]!
    expect(call.url).toBe(CF_URL)
    expect(call.init?.method).toBe('POST')
    expect((call.init?.headers as Record<string, string>).Authorization).toBe('Bearer test-token')
    const body = JSON.parse(String(call.init?.body)) as { audio: string }
    expect(Object.keys(body)).toEqual(['audio'])
    expect(body.audio).toMatch(/^[A-Za-z0-9+/]+=*$/)
    expect(Uint8Array.from(atob(body.audio), (c) => c.charCodeAt(0))).toEqual(bytes)
  })

  test('an empty transcript is saved as ready with the sentence for silence', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(ok('   ', 4))
    await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t)))
    await runScheduled(t)
    const [entry] = await entries(t)
    expect(entry).toMatchObject({ status: 'ready', text: 'Nothing was heard in this recording.' })
  })

  test('the same clientId twice makes one entry and one transcription call; the duplicate upload is deleted', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(ok('once', 10))
    const first = await upload(t)
    const second = await upload(t)
    const a = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(first)))
    const b = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(second)))
    expect(b.entryId).toBe(a.entryId)
    expect(await fileExists(t, second)).toBe(false)
    await runScheduled(t)
    // A re-send after the transcript landed returns the ready entry and does not throw.
    const third = await upload(t)
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(third))).toEqual({ entryId: a.entryId, status: 'ready' })
    expect(await fileExists(t, third)).toBe(false)
    // A re-send of the original (already deleted) file id is answered, not thrown.
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(first))).toEqual({ entryId: a.entryId, status: 'ready' })
    expect(await entries(t)).toHaveLength(1)
    expect(fetchCalls).toHaveLength(1)
  })

  test("a re-send carrying another entry's file id never deletes that entry's audio", async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const heldAudio = await upload(t)
    await insertEntry(t, kin.id, { status: 'held', heldReason: 'allowance', source: 'voice', text: '', audioId: heldAudio })
    await insertEntry(t, kin.id, { clientId: 'rec-1', status: 'ready', source: 'voice', text: 'done' })
    await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(heldAudio))
    expect(await fileExists(t, heldAudio)).toBe(true)
  })

  test('a claimed length of 1 s with a reported length of 600 s leaves 600 s used', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(ok('long walk', 600.02))
    await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t), { durationSec: 1 }))
    expect(await usage(t, kin.id)).toBe(1)
    await runScheduled(t)
    expect(await usage(t, kin.id)).toBe(600)
    expect(await kin.as.query(api.journal.access, {})).toEqual({ allowed: true, secondsLeftToday: DAILY_ALLOWANCE_SEC - 600 })
  })

  test('past the allowance the entry is held, nothing is sent, the audio is kept; the 21st held entry is refused', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId: kin.id, day: TODAY, seconds: DAILY_ALLOWANCE_SEC }))
    const audio = await upload(t)
    const held = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio)))
    expect(held.status).toBe('held')
    await runScheduled(t)
    const [entry] = await entries(t)
    expect(entry).toMatchObject({ status: 'held', heldReason: 'allowance' })
    expect(await fileExists(t, audio)).toBe(true)
    expect(fetchCalls).toHaveLength(0)
    expect(await usage(t, kin.id)).toBe(DAILY_ALLOWANCE_SEC)
    expect(await kin.as.query(api.journal.access, {})).toEqual({ allowed: true, secondsLeftToday: 0 })

    for (let i = 1; i < MAX_HELD_ENTRIES; i++) {
      await insertEntry(t, kin.id, { status: 'held', heldReason: 'allowance', source: 'voice', text: '' })
    }
    const twentyFirst = await upload(t)
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(twentyFirst, { clientId: 'rec-21' }))).toEqual({
      refused: true,
      code: 'journal',
      message: 'Too many recordings are waiting. Delete one or wait until tomorrow.',
    })
    expect(await entries(t)).toHaveLength(MAX_HELD_ENTRIES)
    expect(fetchCalls).toHaveLength(0)
  })

  // Returned, not thrown (contract Amendment 1), so the delete commits.
  test('the 21st held upload is refused and its file is deleted', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId: kin.id, day: TODAY, seconds: DAILY_ALLOWANCE_SEC }))
    for (let i = 0; i < MAX_HELD_ENTRIES; i++) {
      await insertEntry(t, kin.id, { status: 'held', heldReason: 'allowance', source: 'voice', text: '' })
    }
    const extra = await upload(t)
    const result = await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(extra, { clientId: 'rec-21' }))
    expect(result).toMatchObject({ refused: true, code: 'journal' })
    expect(await fileExists(t, extra)).toBe(false)
    expect(await entries(t)).toHaveLength(MAX_HELD_ENTRIES)
  })

  test('a 600 s recording arriving with 60 s left today is transcribed whole, not held', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId: kin.id, day: TODAY, seconds: DAILY_ALLOWANCE_SEC - 60 }))
    stubTranscriber(ok('a long walk', 600))
    const created = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t), { durationSec: 600 })))
    expect(created).toMatchObject({ status: 'transcribing' })
    await runScheduled(t)
    expect((await entries(t))[0]).toMatchObject({ status: 'ready', text: 'a long walk' })
    expect(fetchCalls).toHaveLength(1)
    expect(await usage(t, kin.id)).toBe(DAILY_ALLOWANCE_SEC - 60 + 600)
    expect(await kin.as.query(api.journal.access, {})).toEqual({ allowed: true, secondsLeftToday: 0 })
  })

  test('a file over the transcription limit and under the ceiling is held as tooLarge', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t, { size: TRANSCRIBE_MAX_BYTES + 1 })
    expect(made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio))).status).toBe('held')
    await runScheduled(t)
    const [entry] = await entries(t)
    expect(entry).toMatchObject({ status: 'held', heldReason: 'tooLarge', audioId: audio })
    expect(await fileExists(t, audio)).toBe(true)
    expect(await usage(t, kin.id)).toBe(0)
    expect(fetchCalls).toHaveLength(0)
  })

  test('a non-audio file, a missing file and a file over the ceiling are refused for good, with no entry', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const text = await upload(t, { type: 'text/plain' })
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(text))).toEqual({
      refused: true,
      code: 'journalPermanent',
      message: "That file isn't an audio recording",
    })
    const untyped = await upload(t, { type: '' })
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(untyped))).toMatchObject({ refused: true, code: 'journalPermanent' })
    const gone = await upload(t)
    await t.run(async (ctx) => ctx.storage.delete(gone))
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(gone))).toEqual({
      refused: true,
      code: 'journalPermanent',
      message: "That file isn't an audio recording",
    })
    const huge = await upload(t, { size: UPLOAD_CEILING_BYTES + 1 })
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(huge))).toEqual({
      refused: true,
      code: 'journalPermanent',
      message: 'That recording is too large to keep',
    })
    expect(await entries(t)).toHaveLength(0)
    expect(await usage(t, kin.id)).toBe(0)
    expect(fetchCalls).toHaveLength(0)
  })

  // Returned, not thrown (contract Amendment 1), so the delete commits.
  test('a non-audio upload is deleted when refused', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const text = await upload(t, { type: 'text/plain' })
    const untyped = await upload(t, { type: '' })
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(text))).toMatchObject({ refused: true })
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(untyped))).toMatchObject({ refused: true })
    expect(await fileExists(t, text)).toBe(false)
    expect(await fileExists(t, untyped)).toBe(false)
  })

  test('an upload over the ceiling is deleted when refused', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const huge = await upload(t, { size: UPLOAD_CEILING_BYTES + 1 })
    expect(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(huge))).toMatchObject({ refused: true, code: 'journalPermanent' })
    expect(await fileExists(t, huge)).toBe(false)
  })

  test('a file another entry holds is refused for good, and the file still exists', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const sam = await signUp(t, SAM)
    const audio = await upload(t)
    await insertEntry(t, kin.id, { status: 'held', heldReason: 'allowance', source: 'voice', text: '', audioId: audio })
    expect(await sam.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio, { clientId: 'sam-1' }))).toEqual({
      refused: true,
      code: 'journalPermanent',
      message: 'That recording belongs to another entry',
    })
    expect(await fileExists(t, audio)).toBe(true)
    expect(await entries(t)).toHaveLength(1)
  })

  test('bad fields are refused with a sentence and write nothing', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t)
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ clientId: '' }, "That entry's id isn't valid"],
      [{ clientId: 'x'.repeat(65) }, "That entry's id isn't valid"],
      [{ clientId: 'bad id' }, "That entry's id isn't valid"],
      [{ date: '2026-02-30' }, "That date isn't a valid day"],
      [{ mode: 'rant' }, "That journal mode doesn't exist"],
      [{ recordedAt: NOON + 25 * 60 * 60 * 1000 }, "That recording time isn't valid"],
      [{ recordedAt: Number.NaN }, "That recording time isn't valid"],
    ]
    for (const [over, message] of cases) {
      const data = await refusal(kin.as.mutation(api.journal.createVoiceEntry, { ...voiceArgs(audio), ...over }))
      expect(data, JSON.stringify(over)).toEqual({ code: 'journal', message })
    }
    expect(await entries(t)).toHaveLength(0)
    expect(await fileExists(t, audio)).toBe(true)
  })
})

describe('provider failure and retry', () => {
  test('a 500 three times leaves the entry failed with the audio; Try again then succeeds', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(serverError())
    const audio = await upload(t)
    const { entryId } = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio)))
    await runScheduled(t)

    let [entry] = await entries(t)
    expect(entry).toMatchObject({ status: 'failed', attempts: 3, audioId: audio })
    expect(await fileExists(t, audio)).toBe(true)
    expect(fetchCalls).toHaveLength(3)
    // Reserved once, never refunded or doubled by the retries.
    expect(await usage(t, kin.id)).toBe(30)

    stubTranscriber(ok('second time lucky', 30))
    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId })).toEqual({ status: 'transcribing' })
    expect(await usage(t, kin.id)).toBe(30)
    await runScheduled(t)
    ;[entry] = await entries(t)
    expect(entry).toMatchObject({ status: 'ready', text: 'second time lucky' })
    expect(entry!.audioId).toBeUndefined()
    expect(await fileExists(t, audio)).toBe(false)
  })

  test('the tries wait 30 s and then 2 min', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(serverError())
    await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t)))
    vi.advanceTimersByTime(1)
    await t.finishInProgressScheduledFunctions()
    expect(fetchCalls).toHaveLength(1)
    vi.advanceTimersByTime(29_000)
    await t.finishInProgressScheduledFunctions()
    expect(fetchCalls).toHaveLength(1)
    vi.advanceTimersByTime(1_000)
    await t.finishInProgressScheduledFunctions()
    expect(fetchCalls).toHaveLength(2)
    vi.advanceTimersByTime(119_000)
    await t.finishInProgressScheduledFunctions()
    expect(fetchCalls).toHaveLength(2)
    vi.advanceTimersByTime(1_000)
    await t.finishInProgressScheduledFunctions()
    expect(fetchCalls).toHaveLength(3)
    const [entry] = await entries(t)
    expect(entry).toMatchObject({ status: 'failed', attempts: 3 })
  })

  test('a thrown fetch and a success:false body fail the same way', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(() => new Response(JSON.stringify({ success: false, errors: [{ message: 'nope' }] }), { status: 200 }))
    await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t)))
    await runScheduled(t)
    expect((await entries(t))[0]).toMatchObject({ status: 'failed', attempts: 3 })
    expect(fetchCalls).toHaveLength(3)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down')
      }),
    )
    await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t), { clientId: 'rec-2' }))
    await runScheduled(t)
    const second = (await entries(t)).find((e) => e.clientId === 'rec-2')
    expect(second).toMatchObject({ status: 'failed', attempts: 3 })
  })

  test('a missing CLOUDFLARE_AI_TOKEN fails the same way without calling fetch', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    delete process.env.CLOUDFLARE_AI_TOKEN
    stubTranscriber(ok('never', 1))
    const audio = await upload(t)
    await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio))
    await runScheduled(t)
    expect((await entries(t))[0]).toMatchObject({ status: 'failed', attempts: 3, audioId: audio })
    expect(fetchCalls).toHaveLength(0)
    expect(await fileExists(t, audio)).toBe(true)
  })

  test('a stale transcribing entry: refused before ten minutes, accepted after, not reserved twice', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t)
    const entryId = await insertEntry(t, kin.id, {
      status: 'transcribing',
      source: 'voice',
      text: '',
      audioId: audio,
      durationSec: 40,
      usageDay: TODAY,
      usageSec: 40,
      updatedAt: NOON,
    })
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId: kin.id, day: TODAY, seconds: 40 }))

    vi.setSystemTime(NOON + STALE_TRANSCRIBING_MS - 1)
    expect(await refusal(kin.as.mutation(api.journal.retryTranscription, { entryId }))).toEqual({ code: 'journal', message: NOT_AGAIN })

    vi.setSystemTime(NOON + STALE_TRANSCRIBING_MS)
    stubTranscriber(ok('late but here', 40))
    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId })).toEqual({ status: 'transcribing' })
    expect(await usage(t, kin.id)).toBe(40)
    await runScheduled(t)
    expect((await entries(t))[0]).toMatchObject({ status: 'ready', text: 'late but here' })
  })

  test('a ready or typed entry is never transcribed again', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const entryId = await insertEntry(t, kin.id)
    expect(await refusal(kin.as.mutation(api.journal.retryTranscription, { entryId }))).toEqual({ code: 'journal', message: NOT_AGAIN })
  })

  test('a held entry stays held while still past the allowance, and goes once the day turns', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId: kin.id, day: TODAY, seconds: DAILY_ALLOWANCE_SEC }))
    const { entryId } = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t), { durationSec: 90 })))
    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId })).toEqual({ status: 'held' })
    expect(fetchCalls).toHaveLength(0)

    vi.setSystemTime(Date.UTC(2026, 11, 6, 8, 0, 0))
    stubTranscriber(ok('tomorrow came', 90))
    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId })).toEqual({ status: 'transcribing' })
    expect(await usage(t, kin.id, '2026-12-06')).toBe(90)
    await runScheduled(t)
    expect((await entries(t))[0]).toMatchObject({ status: 'ready', text: 'tomorrow came' })
    expect((await entries(t))[0]!.heldReason).toBeUndefined()
  })

  test('a failed entry from yesterday reserves again today; one from today does not', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const yesterdayAudio = await upload(t)
    const old = await insertEntry(t, kin.id, {
      status: 'failed', source: 'voice', text: '', audioId: yesterdayAudio, durationSec: 50, usageDay: '2026-12-04', usageSec: 50, attempts: 3,
    })
    stubTranscriber(ok('ok', 50))
    await kin.as.mutation(api.journal.retryTranscription, { entryId: old })
    expect(await usage(t, kin.id)).toBe(50)
    const entry = await t.run(async (ctx) => ctx.db.get(old))
    expect(entry).toMatchObject({ usageDay: TODAY, usageSec: 50, attempts: 0 })
  })
})

// ── edit, delete, typed ─────────────────────────────────────────────────────

describe('edit and delete', () => {
  test('remove deletes the entry and its audio', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t)
    const entryId = await insertEntry(t, kin.id, { status: 'failed', source: 'voice', text: '', audioId: audio })
    expect(await kin.as.mutation(api.journal.remove, { entryId })).toBeNull()
    expect(await entries(t)).toHaveLength(0)
    expect(await fileExists(t, audio)).toBe(false)
  })

  test('remove of a transcribing entry also stops its late transcript from landing', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(ok('too late', 30))
    const audio = await upload(t)
    const { entryId } = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio)))
    await kin.as.mutation(api.journal.remove, { entryId })
    await runScheduled(t)
    expect(await entries(t)).toHaveLength(0)
    expect(await fileExists(t, audio)).toBe(false)
    expect(fetchCalls).toHaveLength(0)
  })

  test('updateText changes a ready entry and refuses empty text and a transcribing entry', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const ready = await insertEntry(t, kin.id, { text: 'first draft' })
    vi.setSystemTime(NOON + 5_000)
    expect(await kin.as.mutation(api.journal.updateText, { entryId: ready, text: '  second draft  ' })).toBeNull()
    expect(await t.run(async (ctx) => ctx.db.get(ready))).toMatchObject({ text: 'second draft', updatedAt: NOON + 5_000 })

    expect(await refusal(kin.as.mutation(api.journal.updateText, { entryId: ready, text: '   ' }))).toEqual({
      code: 'journal',
      message: 'Write something before saving',
    })
    expect((await refusal(kin.as.mutation(api.journal.updateText, { entryId: ready, text: 'x'.repeat(50001) }))).code).toBe('journal')

    const busy = await insertEntry(t, kin.id, { status: 'transcribing', source: 'voice', text: '' })
    expect(await refusal(kin.as.mutation(api.journal.updateText, { entryId: busy, text: 'mine' }))).toEqual({
      code: 'journal',
      message: 'This entry is still being transcribed. Edit it once the text is in.',
    })
    expect(await t.run(async (ctx) => ctx.db.get(busy))).toMatchObject({ text: '' })
  })

  test('failed and held entries are editable', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    for (const status of ['failed', 'held'] as const) {
      const id = await insertEntry(t, kin.id, { status, source: 'voice', text: '' })
      await kin.as.mutation(api.journal.updateText, { entryId: id, text: `typed for ${status}` })
      expect(await t.run(async (ctx) => ctx.db.get(id))).toMatchObject({ text: `typed for ${status}`, status })
    }
  })
})

describe('typed entries', () => {
  test('ready at once, idempotent on clientId, and use no allowance', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const args = { clientId: 'typed-1', text: '  Three good things.  ', mode: 'goodThings', date: TODAY, recordedAt: NOON }
    const a = await kin.as.mutation(api.journal.createTypedEntry, args)
    const b = await kin.as.mutation(api.journal.createTypedEntry, { ...args, text: 'different' })
    expect(b.entryId).toBe(a.entryId)
    const all = await entries(t)
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ status: 'ready', source: 'typed', text: 'Three good things.', mode: 'goodThings' })
    expect(await usage(t, kin.id)).toBe(0)
    expect(await kin.as.query(api.journal.access, {})).toEqual({ allowed: true, secondsLeftToday: DAILY_ALLOWANCE_SEC })
    expect(fetchCalls).toHaveLength(0)
    expect(await refusal(kin.as.mutation(api.journal.createTypedEntry, { ...args, clientId: 'typed-2', text: '' }))).toEqual({
      code: 'journal',
      message: 'Write something before saving',
    })
  })
})

// ── what leaves the server ──────────────────────────────────────────────────

describe('EntryView', () => {
  test('carries exactly the contract fields; never userId, audioId or attempts', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t)
    await insertEntry(t, kin.id, {
      status: 'held', heldReason: 'tooLarge', source: 'voice', text: '', audioId: audio, durationSec: 12, cutShort: true,
      attempts: 2, usageDay: TODAY, usageSec: 12,
    })
    await insertEntry(t, kin.id, { recordedAt: NOON - 1 })
    const { page } = await kin.as.query(api.journal.list, { paginationOpts: { numItems: 10, cursor: null } })
    expect(Object.keys(page[0]!).sort()).toEqual(
      ['_id', 'clientId', 'cutShort', 'date', 'durationSec', 'hasAudio', 'heldReason', 'mode', 'recordedAt', 'source', 'status', 'text', 'updatedAt'].sort(),
    )
    expect(page[0]!.hasAudio).toBe(true)
    expect(Object.keys(page[1]!).sort()).toEqual(
      ['_id', 'clientId', 'date', 'hasAudio', 'mode', 'recordedAt', 'source', 'status', 'text', 'updatedAt'].sort(),
    )
    for (const e of page) {
      for (const hidden of ['userId', 'audioId', 'attempts', 'usageDay', 'usageSec', 'manualRetryDay', 'manualRetries', '_creationTime']) {
        expect(e).not.toHaveProperty(hidden)
      }
    }
    expect(JSON.stringify(page)).not.toContain(kin.id)
  })

  test('list is newest first by recordedAt and never pages more than 50', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    for (let i = 0; i < 55; i++) await insertEntry(t, kin.id, { recordedAt: NOON - i * 1000, text: `e${i}` })
    const first = await kin.as.query(api.journal.list, { paginationOpts: { numItems: 500, cursor: null } })
    expect(first.page).toHaveLength(50)
    expect(first.page[0]!.text).toBe('e0')
    expect(first.page[49]!.text).toBe('e49')
    expect(first.isDone).toBe(false)
    const second = await kin.as.query(api.journal.list, { paginationOpts: { numItems: 50, cursor: first.continueCursor } })
    expect(second.page.map((e) => e.text)).toEqual(['e50', 'e51', 'e52', 'e53', 'e54'])
  })
})

describe('nothing leaks', () => {
  test('admin and challenge reads carry no journal text or field', async () => {
    const t = convexTest(schema, modules)
    process.env.ADMIN_EMAILS = KIN
    const kin = await signUp(t, KIN)
    const SECRET = 'Zebra-umbrella confession 4471'
    await kin.as.mutation(api.journal.createTypedEntry, { clientId: 'leak-1', text: SECRET, mode: 'slipped', date: TODAY, recordedAt: NOON })
    await insertEntry(t, kin.id, { text: `${SECRET} again` })

    const { challengeId } = await kin.as.mutation(api.challenges.createChallenge, {
      name: 'December', startDate: '2026-12-01', endDate: '2026-12-31', goals: [], donts: [],
      planDeadline: '10:00', checkinDeadline: '23:59', timezone: 'Europe/Berlin', displayName: 'Kin',
    })
    await kin.as.mutation(api.challenges.syncDaySummary, { date: TODAY, summary: emptySummary(), timezone: 'Europe/Berlin' })

    const admin = await kin.as.query(api.challenges.adminListChallenges, {})
    const cards = await kin.as.query(api.challenges.dayCards, { challengeId, myDate: TODAY, partnerDate: TODAY })
    const today = await kin.as.query(api.challenges.todayCards, { myDate: TODAY, cards: [{ challengeId, partnerDate: TODAY }] })
    for (const result of [admin, cards, today]) {
      const s = JSON.stringify(result)
      expect(s).not.toContain('Zebra-umbrella')
      expect(s.toLowerCase()).not.toContain('journal')
    }
    expect(admin.length).toBeGreaterThan(0)
    expect(cards).not.toBeNull()
  })

  test('no journal module writes planner, challenge or settings tables', () => {
    const sources = import.meta.glob('./journal*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
    const files = Object.keys(sources).filter((f) => !f.endsWith('.test.ts'))
    expect(files.sort()).toEqual(['./journal.ts', './journalInternal.ts', './journalTranscribe.ts'])
    for (const f of files) {
      for (const table of ['plannerDays', 'challengeDays', 'userSettings']) {
        expect(sources[f], `${f} mentions ${table}`).not.toContain(table)
      }
    }
  })

  test('journal modules log no text: no console.log, and console.error carries only fixed strings, ids and a status', () => {
    const sources = import.meta.glob('./journal*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
    for (const [f, src] of Object.entries(sources)) {
      if (f.endsWith('.test.ts')) continue
      expect(src, f).not.toMatch(/console\.(log|info|warn|debug)\(/)
      for (const m of src.matchAll(/console\.error\(([^)]*)\)/g)) {
        const args = m[1]!.split(',').map((a) => a.trim())
        for (const a of args) {
          expect(/^"[^"]*"$/.test(a) || a === 'entryId' || a === 'response.status', `${f}: ${a}`).toBe(true)
        }
      }
    }
  })
})

describe('round 3: retry cap, overlapping runs, missing audio', () => {
  async function failedEntry(t: T, userId: string) {
    const audio = await upload(t)
    const entryId = await insertEntry(t, userId, {
      status: 'failed', source: 'voice', text: '', audioId: audio, durationSec: 20, usageDay: TODAY, usageSec: 20, attempts: 3,
    })
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId, day: TODAY, seconds: 20 }))
    return { entryId, audio }
  }

  test('"Try again" sends one entry at most three times a UTC day; the fourth is refused and sends nothing', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const { entryId, audio } = await failedEntry(t, kin.id)
    stubTranscriber(serverError())

    for (let i = 1; i <= 3; i++) {
      expect(await kin.as.mutation(api.journal.retryTranscription, { entryId })).toEqual({ status: 'transcribing' })
      await runScheduled(t)
      expect((await entries(t))[0]).toMatchObject({ status: 'failed' })
      expect(fetchCalls).toHaveLength(3 * i)
    }
    const callsBefore = fetchCalls.length
    expect(await refusal(kin.as.mutation(api.journal.retryTranscription, { entryId }))).toEqual({ code: 'journal', message: NOT_AGAIN })
    await runScheduled(t)
    expect(fetchCalls).toHaveLength(callsBefore)
    const scheduled = await t.run(async (ctx) => ctx.db.system.query('_scheduled_functions').collect())
    expect(scheduled.filter((s) => s.state.kind === 'pending')).toHaveLength(0)
    expect((await entries(t))[0]).toMatchObject({ status: 'failed', audioId: audio })

    vi.setSystemTime(Date.UTC(2026, 11, 6, 9, 0, 0))
    stubTranscriber(ok('next day', 20))
    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId })).toEqual({ status: 'transcribing' })
    await runScheduled(t)
    expect((await entries(t))[0]).toMatchObject({ status: 'ready', text: 'next day' })
  })

  test('a retry that ends held does not count against the cap', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const { entryId } = await failedEntry(t, kin.id)
    await t.run(async (ctx) => {
      await ctx.db.patch(entryId, { usageDay: '2026-12-04', manualRetryDay: TODAY, manualRetries: 2 })
      const row = (await ctx.db.query('journalUsage').collect())[0]!
      await ctx.db.patch(row._id, { seconds: DAILY_ALLOWANCE_SEC })
    })
    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId })).toEqual({ status: 'held' })
    expect(await t.run(async (ctx) => ctx.db.get(entryId))).toMatchObject({ manualRetries: 2 })
    expect(fetchCalls).toHaveLength(0)
  })

  test('two overlapping runs on one entry: ready once, usage corrected once, file gone, neither throws', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t)
    const entryId = await insertEntry(t, kin.id, {
      status: 'transcribing', source: 'voice', text: '', audioId: audio, durationSec: 30, usageDay: TODAY, usageSec: 30,
    })
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId: kin.id, day: TODAY, seconds: 30 }))

    // Hold both calls at the provider until both have arrived, then answer both with a 200.
    let release!: () => void
    const bothIn = new Promise<void>((resolve) => (release = resolve))
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init })
        if (fetchCalls.length === 2) release()
        await bothIn
        return ok('heard once', 45)()
      }),
    )
    const results = await Promise.allSettled([
      t.action(internal.journalTranscribe.run, { entryId }),
      t.action(internal.journalTranscribe.run, { entryId }),
    ])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(fetchCalls).toHaveLength(2)
    const entry = await t.run(async (ctx) => ctx.db.get(entryId))
    expect(entry).toMatchObject({ status: 'ready', text: 'heard once', durationSec: 45, usageSec: 45 })
    expect(entry!.audioId).toBeUndefined()
    expect(await usage(t, kin.id)).toBe(45)
    expect(await fileExists(t, audio)).toBe(false)
    expect(await entries(t)).toHaveLength(1)
  })

  test('a failed entry whose audio is gone cannot be retried, but can still be edited and removed', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const { entryId, audio } = await failedEntry(t, kin.id)
    await t.run(async (ctx) => ctx.storage.delete(audio))
    expect(await refusal(kin.as.mutation(api.journal.retryTranscription, { entryId }))).toEqual({ code: 'journal', message: NOT_AGAIN })
    expect(fetchCalls).toHaveLength(0)
    await kin.as.mutation(api.journal.updateText, { entryId, text: 'typed it instead' })
    expect(await t.run(async (ctx) => ctx.db.get(entryId))).toMatchObject({ text: 'typed it instead', status: 'failed' })
    expect(await kin.as.mutation(api.journal.remove, { entryId })).toBeNull()
    expect(await entries(t)).toHaveLength(0)
  })
})

describe('review fixes: the size floor and the in-flight cap', () => {
  const FOUR_MB = 4 * 1024 * 1024
  const FOUR_MB_FLOOR = Math.floor(FOUR_MB / FLOOR_BYTES_PER_SEC) // 262

  test('a 4 MB file claiming 1 s reserves at least the floor its size implies', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t, { size: FOUR_MB })
    const { entryId, status } = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio, { durationSec: 1 })))
    expect(status).toBe('transcribing')
    expect(await usage(t, kin.id)).toBeGreaterThanOrEqual(FOUR_MB_FLOOR)
    // The entry keeps the claim it was given; only what it reserves is raised.
    expect(await t.run(async (ctx) => ctx.db.get(entryId))).toMatchObject({ durationSec: 1, usageDay: TODAY, usageSec: FOUR_MB_FLOOR })
  })

  test('five 4 MB uploads claiming 1 s each stop being sent once the day reaches the allowance', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    // 1,300 s already used today: two uploads at the floor take the day past 1,800 s.
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId: kin.id, day: TODAY, seconds: 1300 }))
    stubTranscriber(ok('heard'))
    const statuses: string[] = []
    const audios: Array<Id<'_storage'>> = []
    for (let i = 1; i <= 5; i++) {
      const audio = await upload(t, { size: FOUR_MB })
      audios.push(audio)
      statuses.push(made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio, { clientId: `big-${i}`, durationSec: 1 }))).status)
      // Checked before any transcription runs, so no reported length has corrected anything yet.
      expect(await usage(t, kin.id)).toBe(1300 + Math.min(i, 2) * FOUR_MB_FLOOR)
    }
    expect(statuses).toEqual(['transcribing', 'transcribing', 'held', 'held', 'held'])
    await runScheduled(t)
    expect(fetchCalls).toHaveLength(2)
    const rows = await entries(t)
    for (const i of [3, 4, 5]) {
      expect(rows.find((e) => e.clientId === `big-${i}`)).toMatchObject({ status: 'held', heldReason: 'allowance', audioId: audios[i - 1] })
      expect(await fileExists(t, audios[i - 1]!)).toBe(true)
    }
  })

  test('a normal 2.2 MB, 600 s recording reserves 600', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t, { size: 2_262_709 })
    const { entryId } = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(audio, { durationSec: 600 })))
    expect(await usage(t, kin.id)).toBe(600)
    expect(await t.run(async (ctx) => ctx.db.get(entryId))).toMatchObject({ durationSec: 600, usageSec: 600 })
  })

  test('a retry reserves at least the size floor too', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const audio = await upload(t, { size: FOUR_MB })
    const entryId = await insertEntry(t, kin.id, {
      status: 'failed', source: 'voice', text: '', audioId: audio, durationSec: 1, usageDay: '2026-12-04', usageSec: 1, attempts: 3,
    })
    stubTranscriber(ok('ok'))
    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId })).toEqual({ status: 'transcribing' })
    expect(await usage(t, kin.id)).toBe(FOUR_MB_FLOOR)
    expect(await t.run(async (ctx) => ctx.db.get(entryId))).toMatchObject({ usageDay: TODAY, usageSec: FOUR_MB_FLOOR })
  })

  test('at most five entries transcribe at once: the sixth upload is held and sent after Try again', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    stubTranscriber(ok('heard', 30))
    for (let i = 1; i <= MAX_TRANSCRIBING_ENTRIES; i++) {
      const r = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t), { clientId: `in-${i}` })))
      expect(r.status).toBe('transcribing')
    }
    const sixthAudio = await upload(t)
    const sixth = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(sixthAudio, { clientId: 'in-6' })))
    expect(sixth.status).toBe('held')
    expect(await t.run(async (ctx) => ctx.db.get(sixth.entryId))).toMatchObject({ status: 'held', heldReason: 'allowance', audioId: sixthAudio })
    // Nothing was reserved for it, and a file over the transcription limit is still held as tooLarge.
    expect(await usage(t, kin.id)).toBe(MAX_TRANSCRIBING_ENTRIES * 30)
    const big = made(await kin.as.mutation(api.journal.createVoiceEntry, voiceArgs(await upload(t, { size: TRANSCRIBE_MAX_BYTES + 1 }), { clientId: 'in-7' })))
    expect(await t.run(async (ctx) => ctx.db.get(big.entryId))).toMatchObject({ status: 'held', heldReason: 'tooLarge' })

    await runScheduled(t)
    expect(fetchCalls).toHaveLength(MAX_TRANSCRIBING_ENTRIES)
    expect(await fileExists(t, sixthAudio)).toBe(true)

    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId: sixth.entryId })).toEqual({ status: 'transcribing' })
    await runScheduled(t)
    expect(fetchCalls).toHaveLength(MAX_TRANSCRIBING_ENTRIES + 1)
    expect(await t.run(async (ctx) => ctx.db.get(sixth.entryId))).toMatchObject({ status: 'ready', text: 'heard' })
  })

  test('Try again respects the cap too, but a stale entry being retried does not count against itself', async () => {
    const t = convexTest(schema, modules)
    const kin = await signUp(t, KIN)
    const inFlight: Array<Id<'journalEntries'>> = []
    for (let i = 0; i < MAX_TRANSCRIBING_ENTRIES; i++) {
      inFlight.push(
        await insertEntry(t, kin.id, {
          status: 'transcribing', source: 'voice', text: '', audioId: await upload(t), durationSec: 20, usageDay: TODAY, usageSec: 20, updatedAt: NOON,
        }),
      )
    }
    await t.run(async (ctx) => ctx.db.insert('journalUsage', { userId: kin.id, day: TODAY, seconds: MAX_TRANSCRIBING_ENTRIES * 20 }))
    const failed = await insertEntry(t, kin.id, {
      status: 'failed', source: 'voice', text: '', audioId: await upload(t), durationSec: 20, usageDay: TODAY, usageSec: 20, attempts: 3,
    })
    stubTranscriber(ok('heard', 20))

    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId: failed })).toEqual({ status: 'held' })
    expect(await t.run(async (ctx) => ctx.db.get(failed))).toMatchObject({ status: 'held', heldReason: 'allowance' })
    expect((await t.run(async (ctx) => ctx.db.get(failed)))!.manualRetries).toBeUndefined()

    vi.setSystemTime(NOON + STALE_TRANSCRIBING_MS)
    expect(await kin.as.mutation(api.journal.retryTranscription, { entryId: inFlight[0]! })).toEqual({ status: 'transcribing' })
    expect(fetchCalls).toHaveLength(0)
  })
})

describe('internal functions', () => {
  test('journalInternal and journalTranscribe register nothing public; journal registers nothing internal', () => {
    type Registered = { isPublic?: boolean; isInternal?: boolean }
    const registered = (mod: Record<string, unknown>) =>
      Object.entries(mod).filter(([, f]) => typeof f === 'function' && ((f as Registered).isPublic || (f as Registered).isInternal)) as Array<[string, Registered]>

    const internals = [...registered(journalInternalModule), ...registered(journalTranscribeModule)]
    expect(internals.map(([n]) => n).sort()).toEqual(['forTranscription', 'markFailed', 'run', 'saveTranscript'])
    for (const [name, f] of internals) {
      expect(f.isInternal, name).toBe(true)
      expect(f.isPublic, name).toBeFalsy()
    }
    const publics = registered(journalModule)
    expect(publics.map(([n]) => n).sort()).toEqual(
      ['access', 'createTypedEntry', 'createVoiceEntry', 'generateUploadUrl', 'list', 'remove', 'retryTranscription', 'updateText'],
    )
    for (const [name, f] of publics) expect(f.isPublic, name).toBe(true)
    // The references exist only on `internal` in the typed API.
    expect(internal.journalInternal.saveTranscript).toBeDefined()
  })
})
