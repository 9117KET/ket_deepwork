/**
 * convex/journalInternal.ts: the transcription action's database side.
 *
 * Internal only: nothing here is on the public `api`, so no client can call
 * it. Each function does nothing unless the entry still exists, is
 * `transcribing` and holds audio, because a stale retry, a `remove` mid-flight
 * or a rescheduled try can all deliver a late or second run.
 *
 * Also the two allowance helpers `journal.ts` shares (`usedSeconds`,
 * `addUsage`); they are plain functions, not registered ones.
 */

import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server"
import { internal } from "./_generated/api"
import { v } from "convex/values"
import type { Id } from "./_generated/dataModel"
import { MAX_ATTEMPTS, reportedSeconds, retryDelayMs, transcriptText } from "./_shared/journalRules"

/** Seconds already counted against `userId`'s allowance on `day` (a UTC day). One point read. */
export async function usedSeconds(ctx: QueryCtx | MutationCtx, userId: string, day: string): Promise<number> {
  const row = await ctx.db
    .query("journalUsage")
    .withIndex("by_user_and_day", (q) => q.eq("userId", userId).eq("day", day))
    .unique()
  return row?.seconds ?? 0
}

/** Adds `delta` seconds (may be negative) to one day's usage, never below zero. */
export async function addUsage(ctx: MutationCtx, userId: string, day: string, delta: number): Promise<void> {
  const row = await ctx.db
    .query("journalUsage")
    .withIndex("by_user_and_day", (q) => q.eq("userId", userId).eq("day", day))
    .unique()
  if (row) {
    await ctx.db.patch(row._id, { seconds: Math.max(0, row.seconds + delta) })
  } else {
    await ctx.db.insert("journalUsage", { userId, day, seconds: Math.max(0, delta) })
  }
}

/** Deletes a stored file if it still exists (deleting a missing file throws). */
export async function deleteFileIfPresent(ctx: MutationCtx, storageId: Id<"_storage">): Promise<void> {
  if (await ctx.db.system.get("_storage", storageId)) await ctx.storage.delete(storageId)
}

/** What the action needs to send: the audio's id. Null unless the entry is waiting for its transcript. */
export const forTranscription = internalQuery({
  args: { entryId: v.id("journalEntries") },
  handler: async (ctx, { entryId }): Promise<{ audioId: Id<"_storage"> } | null> => {
    const entry = await ctx.db.get(entryId)
    if (!entry || entry.status !== "transcribing" || !entry.audioId) return null
    return { audioId: entry.audioId }
  },
})

/**
 * Stores the transcript, marks the entry ready, corrects the reserved
 * allowance to the length the transcriber reported, and deletes the audio in
 * the same transaction, so a saved transcript never leaves its audio behind.
 * Returns whether it saved.
 */
export const saveTranscript = internalMutation({
  args: { entryId: v.id("journalEntries"), text: v.string(), reportedSec: v.optional(v.number()) },
  handler: async (ctx, args): Promise<boolean> => {
    const entry = await ctx.db.get(args.entryId)
    if (!entry || entry.status !== "transcribing" || !entry.audioId) return false
    const reported = reportedSeconds(args.reportedSec)
    if (reported !== null && entry.usageDay !== undefined) {
      await addUsage(ctx, entry.userId, entry.usageDay, reported - (entry.usageSec ?? 0))
    }
    await ctx.db.patch(entry._id, {
      text: transcriptText(args.text),
      status: "ready",
      heldReason: undefined,
      audioId: undefined,
      updatedAt: Date.now(),
      ...(reported !== null ? { durationSec: reported } : {}),
      ...(reported !== null && entry.usageDay !== undefined ? { usageSec: reported } : {}),
    })
    await deleteFileIfPresent(ctx, entry.audioId)
    return true
  },
})

/**
 * One try failed. Below `MAX_ATTEMPTS` the action is scheduled again after a
 * growing wait (30 s, then 2 min); at the cap the entry is `failed`. The
 * audio is kept either way, so "Try again" can still transcribe it.
 */
export const markFailed = internalMutation({
  args: { entryId: v.id("journalEntries") },
  handler: async (ctx, { entryId }): Promise<null> => {
    const entry = await ctx.db.get(entryId)
    if (!entry || entry.status !== "transcribing" || !entry.audioId) return null
    const attempts = entry.attempts + 1
    if (attempts < MAX_ATTEMPTS) {
      await ctx.db.patch(entryId, { attempts, updatedAt: Date.now() })
      await ctx.scheduler.runAfter(retryDelayMs(attempts), internal.journalTranscribe.run, { entryId })
    } else {
      await ctx.db.patch(entryId, { attempts, status: "failed", updatedAt: Date.now() })
    }
    return null
  },
})
