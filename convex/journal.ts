/**
 * convex/journal.ts: the private voice journal.
 *
 * An entry is spoken (uploaded audio, transcribed by Cloudflare Workers AI in
 * `journalTranscribe.run`) or typed. It is readable, editable and deletable
 * only by the account that made it. The journal is open only to accounts
 * listed in `JOURNAL_EMAILS` (`_shared/journalAccess.ts`); unset means nobody.
 *
 * Every function but `access` runs `requireJournalUser` first, which derives
 * the caller from the session; no function takes a user id. Every read goes
 * through an index on the caller's id, and every lookup by entry id checks
 * the owner and answers "Not one of your entries" for someone else's entry
 * and for a missing one alike.
 *
 * The allowance: at most `DAILY_ALLOWANCE_SEC` of audio per account per UTC
 * day goes to the transcriber. The device's claimed length, never less than
 * the file's size implies (`reservedSeconds`), is reserved in the same
 * mutation that creates the entry and corrected to the reported length when
 * the transcript is saved. Past the allowance, over `TRANSCRIBE_MAX_BYTES`,
 * or with `MAX_TRANSCRIBING_ENTRIES` already in flight, the entry is kept
 * `held` with its audio and nothing is sent; "Try again"
 * (`retryTranscription`) moves it on once it can.
 *
 * Refusals are `ConvexError({ code, message })`: `journal` may succeed later,
 * `journalPermanent` never will for the same upload. Signed out stays a plain
 * `Error("Not authenticated")`, the project's one exception.
 */

import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { internal } from "./_generated/api"
import { paginationOptsValidator } from "convex/server"
import { ConvexError, v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import { getUserId } from "./_shared/auth"
import { isJournalEmail } from "./_shared/journalAccess"
import {
  DAILY_ALLOWANCE_SEC,
  JOURNAL_ERROR_CODE,
  JOURNAL_PERMANENT_CODE,
  MAX_HELD_ENTRIES,
  MAX_MANUAL_RETRIES_PER_DAY,
  MAX_TEXT_CHARS,
  MAX_TRANSCRIBING_ENTRIES,
  TRANSCRIBE_MAX_BYTES,
  UPLOAD_CEILING_BYTES,
  clampDurationSec,
  isIsoDate,
  isJournalMode,
  isStaleTranscription,
  isValidClientId,
  reservedSeconds,
  utcDay,
  type JournalMode,
} from "./_shared/journalRules"
import { addUsage, deleteFileIfPresent, usedSeconds } from "./journalInternal"

type Ctx = QueryCtx | MutationCtx

/** Largest page `list` returns, whatever the client asks for. */
const MAX_PAGE = 50
/** How far ahead of the server's clock a `recordedAt` may be (clock skew), at most. */
const MAX_FUTURE_MS = 24 * 60 * 60 * 1000

const NOT_OPEN = "The journal isn't open for this account yet"
const NOT_YOURS = "Not one of your entries"
const NOT_AGAIN = "This entry can't be transcribed again yet"
const TOO_MANY_HELD = "Too many recordings are waiting. Delete one or wait until tomorrow."
const NOT_AUDIO = "That file isn't an audio recording"
const TOO_LARGE = "That recording is too large to keep"
const TAKEN = "That recording belongs to another entry"

/** The one shape an entry leaves the server in. Never `userId`, `audioId`, `attempts` or usage. */
export interface EntryView {
  _id: Id<"journalEntries">
  clientId: string
  date: string
  recordedAt: number
  mode: JournalMode
  source: "voice" | "typed"
  status: "transcribing" | "ready" | "failed" | "held"
  heldReason?: "allowance" | "tooLarge"
  text: string
  durationSec?: number
  cutShort?: boolean
  updatedAt: number
  hasAudio: boolean
}

/** What `createVoiceEntry` returns: an entry, or a refusal that had to commit (Amendment 1). */
export type CreateVoiceResult =
  | { entryId: Id<"journalEntries">; status: "transcribing" | "held" | "ready" | "failed" }
  | { refused: true; code: "journal" | "journalPermanent"; message: string }

const createVoiceResultValidator = v.union(
  v.object({
    entryId: v.id("journalEntries"),
    status: v.union(v.literal("transcribing"), v.literal("held"), v.literal("ready"), v.literal("failed")),
  }),
  v.object({
    refused: v.literal(true),
    code: v.union(v.literal("journal"), v.literal("journalPermanent")),
    message: v.string(),
  }),
)

// ─── Helpers ──────────────────────────────────────────────────────────────────

function refused(code: "journal" | "journalPermanent", message: string): CreateVoiceResult {
  return { refused: true, code, message }
}

function fail(message: string, code: string = JOURNAL_ERROR_CODE): never {
  throw new ConvexError({ code, message })
}

/** A user's email, from the `users` row (the Password provider's JWT carries none). */
async function userEmail(ctx: Ctx, userId: string): Promise<string | null> {
  const id = ctx.db.normalizeId("users", userId)
  const user = id ? await ctx.db.get(id) : null
  return user?.email ?? null
}

/** The caller's user id, when signed in and on `JOURNAL_EMAILS`. Runs first in every function but `access`. */
async function requireJournalUser(ctx: Ctx): Promise<string> {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) throw new Error("Not authenticated")
  const userId = getUserId(identity.subject)
  if (!isJournalEmail(await userEmail(ctx, userId))) fail(NOT_OPEN)
  return userId
}

/** The caller's own entry, or the refusal that does not say whether the id exists. */
async function ownEntry(ctx: Ctx, userId: string, entryId: Id<"journalEntries">): Promise<Doc<"journalEntries">> {
  const entry = await ctx.db.get(entryId)
  if (!entry || entry.userId !== userId) fail(NOT_YOURS)
  return entry
}

async function entryByClientId(ctx: Ctx, userId: string, clientId: string) {
  return await ctx.db
    .query("journalEntries")
    .withIndex("by_user_and_clientId", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .first()
}

function toView(e: Doc<"journalEntries">): EntryView {
  const view: EntryView = {
    _id: e._id,
    clientId: e.clientId,
    date: e.date,
    recordedAt: e.recordedAt,
    mode: e.mode,
    source: e.source,
    status: e.status,
    text: e.text,
    updatedAt: e.updatedAt,
    hasAudio: e.audioId !== undefined,
  }
  if (e.heldReason !== undefined) view.heldReason = e.heldReason
  if (e.durationSec !== undefined) view.durationSec = e.durationSec
  if (e.cutShort !== undefined) view.cutShort = e.cutShort
  return view
}

function assertEntryFields(args: { clientId: string; mode: string; date: string; recordedAt: number }): JournalMode {
  if (!isValidClientId(args.clientId)) fail("That entry's id isn't valid")
  if (!isIsoDate(args.date)) fail("That date isn't a valid day")
  if (!isJournalMode(args.mode)) fail("That journal mode doesn't exist")
  if (!Number.isFinite(args.recordedAt) || args.recordedAt < 0 || args.recordedAt > Date.now() + MAX_FUTURE_MS) {
    fail("That recording time isn't valid")
  }
  return args.mode
}

/** Text an entry may hold: trimmed, 1 to `MAX_TEXT_CHARS` characters. */
function entryText(raw: string): string {
  const text = raw.trim()
  if (text.length === 0) fail("Write something before saving")
  if (text.length > MAX_TEXT_CHARS) fail(`That entry is too long. The most it can hold is ${MAX_TEXT_CHARS.toLocaleString("en")} characters.`)
  return text
}

/** Held entries the caller already has, counted through an index, reading at most the cap. */
async function heldCount(ctx: Ctx, userId: string): Promise<number> {
  const rows = await ctx.db
    .query("journalEntries")
    .withIndex("by_user_and_status", (q) => q.eq("userId", userId).eq("status", "held"))
    .take(MAX_HELD_ENTRIES)
  return rows.length
}

/**
 * The caller's `transcribing` entries other than `except`, counted through an
 * index, reading at most one more than the cap (so `except` may be among them).
 */
async function transcribingCount(ctx: Ctx, userId: string, except?: Id<"journalEntries">): Promise<number> {
  const rows = await ctx.db
    .query("journalEntries")
    .withIndex("by_user_and_status", (q) => q.eq("userId", userId).eq("status", "transcribing"))
    .take(MAX_TRANSCRIBING_ENTRIES + 1)
  return rows.filter((r) => r._id !== except).length
}

// ─── Reads ────────────────────────────────────────────────────────────────────

/**
 * Whether the caller may use the journal, and how many seconds of audio are
 * left today (UTC). Never throws: the UI uses it to hide the microphone.
 */
export const access = query({
  args: {},
  handler: async (ctx): Promise<{ allowed: boolean; secondsLeftToday: number }> => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return { allowed: false, secondsLeftToday: 0 }
    const userId = getUserId(identity.subject)
    if (!isJournalEmail(await userEmail(ctx, userId))) return { allowed: false, secondsLeftToday: 0 }
    const used = await usedSeconds(ctx, userId, utcDay(Date.now()))
    return { allowed: true, secondsLeftToday: Math.max(0, DAILY_ALLOWANCE_SEC - used) }
  },
})

/** The caller's entries, newest first by `recordedAt`, at most `MAX_PAGE` a page. */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const userId = await requireJournalUser(ctx)
    const numItems = Math.min(MAX_PAGE, Math.max(1, Math.floor(paginationOpts.numItems) || 1))
    const result = await ctx.db
      .query("journalEntries")
      .withIndex("by_user_and_recordedAt", (q) => q.eq("userId", userId))
      .order("desc")
      .paginate({ ...paginationOpts, numItems })
    return { ...result, page: result.page.map(toView) }
  },
})

// ─── Writes ───────────────────────────────────────────────────────────────────

/** A one-hour URL to POST one recording to. Only an allowed caller gets one. */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx): Promise<string> => {
    await requireJournalUser(ctx)
    return await ctx.storage.generateUploadUrl()
  },
})

/**
 * Turns an uploaded recording into an entry. Idempotent on `clientId`: a
 * re-send returns the entry made the first time and deletes the duplicate
 * upload. Inside the allowance and the size limit the entry is
 * `transcribing` and the transcription is scheduled; otherwise it is `held`
 * with its audio and nothing is sent.
 *
 * Five refusals about the file are returned, not thrown (contract
 * Amendment 1): a mutation that throws commits nothing, so a delete before
 * the throw would be rolled back with it. Returning lets the delete hold.
 * Signed out, not listed and bad fields still throw.
 */
export const createVoiceEntry = mutation({
  args: {
    clientId: v.string(),
    storageId: v.id("_storage"),
    durationSec: v.number(),
    mode: v.string(),
    date: v.string(),
    recordedAt: v.number(),
    cutShort: v.optional(v.boolean()),
  },
  returns: createVoiceResultValidator,
  handler: async (ctx, args): Promise<CreateVoiceResult> => {
    const userId = await requireJournalUser(ctx)
    const mode = assertEntryFields(args)

    const existing = await entryByClientId(ctx, userId, args.clientId)
    if (existing) {
      // The duplicate upload goes, unless it is this entry's own audio or any
      // other entry's: a re-send must never delete audio an entry relies on.
      if (existing.audioId !== args.storageId) {
        const holder = await ctx.db
          .query("journalEntries")
          .withIndex("by_audioId", (q) => q.eq("audioId", args.storageId))
          .first()
        if (!holder) await deleteFileIfPresent(ctx, args.storageId)
      }
      return { entryId: existing._id, status: existing.status }
    }

    const file = await ctx.db.system.get("_storage", args.storageId)
    if (!file) return refused(JOURNAL_PERMANENT_CODE, NOT_AUDIO)
    const holder = await ctx.db
      .query("journalEntries")
      .withIndex("by_audioId", (q) => q.eq("audioId", args.storageId))
      .first()
    // Another entry's audio: refused, and the file is kept.
    if (holder) return refused(JOURNAL_PERMANENT_CODE, TAKEN)
    if (!file.contentType || !file.contentType.toLowerCase().startsWith("audio/")) {
      await ctx.storage.delete(args.storageId)
      return refused(JOURNAL_PERMANENT_CODE, NOT_AUDIO)
    }
    if (file.size > UPLOAD_CEILING_BYTES) {
      await ctx.storage.delete(args.storageId)
      return refused(JOURNAL_PERMANENT_CODE, TOO_LARGE)
    }

    const now = Date.now()
    const today = utcDay(now)
    const seconds = clampDurationSec(args.durationSec)
    // What the allowance is charged: the claim, but never less than the file's size implies.
    const reserve = reservedSeconds(args.durationSec, file.size)
    const used = await usedSeconds(ctx, userId, today)
    const heldReason =
      used >= DAILY_ALLOWANCE_SEC
        ? "allowance"
        : file.size > TRANSCRIBE_MAX_BYTES
          ? "tooLarge"
          : (await transcribingCount(ctx, userId)) >= MAX_TRANSCRIBING_ENTRIES
            ? "allowance"
            : null

    // Refused, and this copy goes: the device still has the recording in its outbox.
    if (heldReason && (await heldCount(ctx, userId)) >= MAX_HELD_ENTRIES) {
      await ctx.storage.delete(args.storageId)
      return refused(JOURNAL_ERROR_CODE, TOO_MANY_HELD)
    }

    const base = {
      userId,
      clientId: args.clientId,
      date: args.date,
      recordedAt: args.recordedAt,
      mode,
      source: "voice" as const,
      text: "",
      durationSec: seconds,
      audioId: args.storageId,
      attempts: 0,
      updatedAt: now,
      ...(args.cutShort !== undefined ? { cutShort: args.cutShort } : {}),
    }

    if (heldReason) {
      const entryId = await ctx.db.insert("journalEntries", { ...base, status: "held", heldReason })
      return { entryId, status: "held" }
    }

    const entryId = await ctx.db.insert("journalEntries", {
      ...base,
      status: "transcribing",
      usageDay: today,
      usageSec: reserve,
    })
    await addUsage(ctx, userId, today, reserve)
    await ctx.scheduler.runAfter(0, internal.journalTranscribe.run, { entryId })
    return { entryId, status: "transcribing" }
  },
})

/** A typed entry: `ready` at once, idempotent on `clientId`, no allowance used. */
export const createTypedEntry = mutation({
  args: { clientId: v.string(), text: v.string(), mode: v.string(), date: v.string(), recordedAt: v.number() },
  handler: async (ctx, args): Promise<{ entryId: Id<"journalEntries"> }> => {
    const userId = await requireJournalUser(ctx)
    const mode = assertEntryFields(args)
    const existing = await entryByClientId(ctx, userId, args.clientId)
    if (existing) return { entryId: existing._id }
    const text = entryText(args.text)
    const entryId = await ctx.db.insert("journalEntries", {
      userId,
      clientId: args.clientId,
      date: args.date,
      recordedAt: args.recordedAt,
      mode,
      source: "typed",
      status: "ready",
      text,
      attempts: 0,
      updatedAt: Date.now(),
    })
    return { entryId }
  },
})

/** Replaces an entry's text. Not while it is being transcribed: the transcript would overwrite it. */
export const updateText = mutation({
  args: { entryId: v.id("journalEntries"), text: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const userId = await requireJournalUser(ctx)
    const entry = await ownEntry(ctx, userId, args.entryId)
    if (entry.status === "transcribing") fail("This entry is still being transcribed. Edit it once the text is in.")
    const text = entryText(args.text)
    await ctx.db.patch(entry._id, { text, updatedAt: Date.now() })
    return null
  },
})

/** Deletes an entry and its audio for good. Seconds already used are not given back. */
export const remove = mutation({
  args: { entryId: v.id("journalEntries") },
  handler: async (ctx, args): Promise<null> => {
    const userId = await requireJournalUser(ctx)
    const entry = await ownEntry(ctx, userId, args.entryId)
    if (entry.audioId) await deleteFileIfPresent(ctx, entry.audioId)
    await ctx.db.delete(entry._id)
    return null
  },
})

/**
 * "Try again": for a `failed` entry, a `held` one, or one `transcribing`
 * for longer than `STALE_TRANSCRIBING_MS`. Starts a fresh run of tries. The
 * entry's seconds are reserved again only when they are not already counted
 * under today's UTC day (`usageDay`); a held entry still past the allowance,
 * or still too large, stays held. One entry is sent at most
 * `MAX_MANUAL_RETRIES_PER_DAY` times a UTC day this way; the next is refused.
 */
export const retryTranscription = mutation({
  args: { entryId: v.id("journalEntries") },
  handler: async (ctx, args): Promise<{ status: "transcribing" | "held" }> => {
    const userId = await requireJournalUser(ctx)
    const entry = await ownEntry(ctx, userId, args.entryId)
    const now = Date.now()
    const eligible = entry.status === "failed" || entry.status === "held" || isStaleTranscription(entry, now)
    if (!eligible || !entry.audioId) fail(NOT_AGAIN)
    const file = await ctx.db.system.get("_storage", entry.audioId)
    if (!file) fail(NOT_AGAIN)

    const today = utcDay(now)
    const counted = entry.usageDay === today
    // The same floor as on upload: the stored claim, never less than the file's size implies.
    const seconds = reservedSeconds(entry.durationSec ?? Number.NaN, file.size)
    const heldReason =
      !counted && (await usedSeconds(ctx, userId, today)) >= DAILY_ALLOWANCE_SEC
        ? "allowance"
        : file.size > TRANSCRIBE_MAX_BYTES
          ? "tooLarge"
          : (await transcribingCount(ctx, userId, entry._id)) >= MAX_TRANSCRIBING_ENTRIES
            ? "allowance"
            : null

    if (heldReason) {
      // Nothing is sent, so a retry that ends held does not count against the cap.
      await ctx.db.patch(entry._id, { status: "held", heldReason, attempts: 0, updatedAt: now })
      return { status: "held" }
    }

    // At most `MAX_MANUAL_RETRIES_PER_DAY` runs a UTC day per entry, so
    // "Try again" is never an uncounted route to the paid call.
    const retriesToday = entry.manualRetryDay === today ? (entry.manualRetries ?? 0) : 0
    if (retriesToday >= MAX_MANUAL_RETRIES_PER_DAY) fail(NOT_AGAIN)

    if (!counted) await addUsage(ctx, userId, today, seconds)
    await ctx.db.patch(entry._id, {
      status: "transcribing",
      heldReason: undefined,
      attempts: 0,
      updatedAt: now,
      manualRetryDay: today,
      manualRetries: retriesToday + 1,
      ...(counted ? {} : { usageDay: today, usageSec: seconds }),
    })
    await ctx.scheduler.runAfter(0, internal.journalTranscribe.run, { entryId: entry._id })
    return { status: "transcribing" }
  },
})
