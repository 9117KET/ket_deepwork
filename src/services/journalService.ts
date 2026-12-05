/**
 * services/journalService.ts
 *
 * Client wrappers for `convex/journal.ts`. Every function reference the
 * client uses lives in `journalRefs` below and nowhere else.
 *
 * Each reference is built by name with `makeFunctionReference` and typed
 * here, so this module (and with it the journal's lazy chunks) carries the
 * client's own view of the shapes. The names and shapes must match
 * `convex/journal.ts`; `src/domain/journalContract.test.ts` pins the shared
 * numbers against `convex/_shared/journalRules.ts`.
 *
 * The caller is always the session: no function here takes a user id.
 */

import { ConvexError } from "convex/values"
import { makeFunctionReference, type PaginationOptions, type PaginationResult } from "convex/server"
import { convex } from "../lib/convex"
import { api } from "../../convex/_generated/api"
import type { JournalMode } from "../domain/journalModes"

/** `Id<"journalEntries">` once the generated data model knows the table. */
export type JournalEntryId = string & { readonly __tableName?: "journalEntries" }
/** `Id<"_storage">`. */
export type StorageId = string

export type JournalEntryStatus = "transcribing" | "ready" | "failed" | "held"

/** Exactly the fields `journal.list` returns (contract, "EntryView"). */
export interface JournalEntryView {
  _id: JournalEntryId
  clientId: string
  date: string
  recordedAt: number
  mode: JournalMode
  source: "voice" | "typed"
  status: JournalEntryStatus
  heldReason?: "allowance" | "tooLarge"
  text: string
  durationSec?: number
  cutShort?: boolean
  updatedAt: number
  hasAudio: boolean
}

export interface JournalAccess {
  allowed: boolean
  secondsLeftToday: number
}

type NoArgs = Record<string, never>

/**
 * Contract Amendment 1: refusals that must delete a file are returned, not
 * thrown (a throwing mutation commits nothing). The uploader treats a
 * returned refusal exactly as a thrown one with the same code.
 */
export type CreateVoiceResult =
  | { entryId: JournalEntryId; status: JournalEntryStatus }
  | { refused: true; code: "journal" | "journalPermanent"; message: string }

export const journalRefs = {
  access: /* @__PURE__ */ makeFunctionReference<"query", NoArgs, JournalAccess>("journal:access"),
  list: /* @__PURE__ */ makeFunctionReference<"query", { paginationOpts: PaginationOptions }, PaginationResult<JournalEntryView>>("journal:list"),
  generateUploadUrl: /* @__PURE__ */ makeFunctionReference<"mutation", NoArgs, string>("journal:generateUploadUrl"),
  createVoiceEntry: /* @__PURE__ */ makeFunctionReference<
    "mutation",
    {
      clientId: string
      storageId: StorageId
      durationSec: number
      mode: JournalMode
      date: string
      recordedAt: number
      cutShort?: boolean
    },
    CreateVoiceResult
  >("journal:createVoiceEntry"),
  createTypedEntry: /* @__PURE__ */ makeFunctionReference<
    "mutation",
    { clientId: string; text: string; mode: JournalMode; date: string; recordedAt: number },
    { entryId: JournalEntryId }
  >("journal:createTypedEntry"),
  updateText: /* @__PURE__ */ makeFunctionReference<"mutation", { entryId: JournalEntryId; text: string }, null>("journal:updateText"),
  remove: /* @__PURE__ */ makeFunctionReference<"mutation", { entryId: JournalEntryId }, null>("journal:remove"),
  retryTranscription: /* @__PURE__ */ makeFunctionReference<"mutation", { entryId: JournalEntryId }, { status: "transcribing" | "held" }>(
    "journal:retryTranscription",
  ),
}

export async function generateUploadUrl(): Promise<string> {
  return await convex.mutation(journalRefs.generateUploadUrl, {})
}

export async function createVoiceEntry(args: {
  clientId: string
  storageId: StorageId
  durationSec: number
  mode: JournalMode
  date: string
  recordedAt: number
  cutShort?: boolean
}): Promise<CreateVoiceResult> {
  return await convex.mutation(journalRefs.createVoiceEntry, args)
}

export async function createTypedEntry(args: { clientId: string; text: string; mode: JournalMode; date: string; recordedAt: number }): Promise<JournalEntryId> {
  const { entryId } = await convex.mutation(journalRefs.createTypedEntry, args)
  return entryId
}

export async function updateEntryText(entryId: JournalEntryId, text: string): Promise<void> {
  await convex.mutation(journalRefs.updateText, { entryId, text })
}

export async function removeEntry(entryId: JournalEntryId): Promise<void> {
  await convex.mutation(journalRefs.remove, { entryId })
}

export async function retryTranscription(entryId: JournalEntryId): Promise<"transcribing" | "held"> {
  const { status } = await convex.mutation(journalRefs.retryTranscription, { entryId })
  return status
}

/**
 * Who the server says the caller is, asked once on the token in use now
 * (`users.currentUser`). Not a rendered value: Convex Auth shares the token
 * across tabs, so another tab can switch accounts before this one re-renders.
 */
export async function serverUserId(): Promise<string | null> {
  const user = await convex.query(api.users.currentUser, {})
  return user?.id ?? null
}

/** Every entry of the caller, page by page (the export); never one big read. */
export async function fetchAllEntries(pageSize = 100): Promise<JournalEntryView[]> {
  const all: JournalEntryView[] = []
  let cursor: string | null = null
  for (;;) {
    const page: PaginationResult<JournalEntryView> = await convex.query(journalRefs.list, { paginationOpts: { numItems: pageSize, cursor } })
    all.push(...page.page)
    if (page.isDone) return all
    cursor = page.continueCursor
  }
}

/** A fresh id the server dedupes on, so a re-send never makes a second entry. */
export function newClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  return `j-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

interface RefusalData {
  code?: unknown
  message?: unknown
}

function refusalData(e: unknown): RefusalData | null {
  if (!(e instanceof ConvexError)) return null
  const data: unknown = e.data
  return data && typeof data === "object" ? (data as RefusalData) : null
}

/**
 * The sentence to show for a failed call: the server's own for a refusal
 * (`ConvexError` data survives production redaction), cleaned of Convex's
 * wrapping otherwise. Same rule as `challengeErrorMessage`.
 */
export function journalErrorMessage(e: unknown): string {
  if (e instanceof ConvexError) {
    const message = refusalData(e)?.message
    return typeof message === "string" ? message : String(e.data)
  }
  const raw = e instanceof Error ? e.message : String(e)
  if (/Uncaught Error: /.test(raw)) {
    return raw.replace(/^.*Uncaught Error: /s, "").replace(/\s+at .*$/s, "").trim() || "Something went wrong"
  }
  if (/Server Error/.test(raw)) return "Something went wrong"
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(raw)) return "No connection. It will be sent when you are back online."
  return raw.trim() || "Something went wrong"
}

/**
 * True when a failed send would fail for every recording too: offline, a
 * network error, signed out. A refusal of one recording (a validation
 * sentence, an HTTP error from the upload) is not: the uploader moves on.
 * The refusal sentences that hold for every item are matched by the outbox.
 */
export function journalErrorEndsPass(e: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true
  if (e instanceof ConvexError) return false
  if (e instanceof TypeError) return true
  const raw = e instanceof Error ? e.message : String(e)
  return /Not authenticated|Failed to fetch|NetworkError|Load failed|network|offline/i.test(raw)
}

/** `journal` (can be shown, may pass later), `journalPermanent` (never will), or null. */
export function journalErrorCode(e: unknown): string | null {
  const code = refusalData(e)?.code
  return typeof code === "string" ? code : null
}
