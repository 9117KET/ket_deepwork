"use node"

/**
 * convex/journalTranscribe.ts: sends one journal recording to Cloudflare
 * Workers AI (`@cf/openai/whisper-large-v3-turbo`) and saves the text.
 *
 * A Node action because base64 of a 10-minute file is a few MB, past what the
 * default runtime comfortably holds. It reads the entry only through
 * `journalInternal.forTranscription` and writes only through
 * `saveTranscript` (which also deletes the audio) and `markFailed` (which
 * retries or gives up, keeping the audio).
 *
 * Env (Convex dashboard): CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN (a token
 * with "Workers AI - Read" and "Workers AI - Edit"). Neither is ever returned
 * or logged. Logs carry the entry id and an HTTP status at most: never the
 * text, the audio or the provider's response body.
 */

import { internalAction } from "./_generated/server"
import { internal } from "./_generated/api"
import { v } from "convex/values"
import { bytesToBase64 } from "./_shared/journalRules"

const MODEL = "@cf/openai/whisper-large-v3-turbo"
/** A 10-minute file took 22.6 s in the spike; this bounds a hung call well inside the action's limit. */
const CALL_TIMEOUT_MS = 120_000

interface Transcript {
  text: string
  reportedSec?: number
}

/** The text and length from a Workers AI response, or null when it is not a success. */
function parseResponse(body: unknown): Transcript | null {
  if (typeof body !== "object" || body === null) return null
  const { success, result } = body as { success?: unknown; result?: unknown }
  if (success !== true || typeof result !== "object" || result === null) return null
  const { text, transcription_info } = result as { text?: unknown; transcription_info?: unknown }
  if (typeof text !== "string") return null
  const duration =
    typeof transcription_info === "object" && transcription_info !== null
      ? (transcription_info as { duration?: unknown }).duration
      : undefined
  return typeof duration === "number" ? { text, reportedSec: duration } : { text }
}

export const run = internalAction({
  args: { entryId: v.id("journalEntries") },
  handler: async (ctx, { entryId }): Promise<null> => {
    const job = await ctx.runQuery(internal.journalInternal.forTranscription, { entryId })
    if (!job) return null

    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
    const token = process.env.CLOUDFLARE_AI_TOKEN
    if (!accountId || !token) {
      console.error("[journal] transcriber is not configured; entry", entryId)
      await ctx.runMutation(internal.journalInternal.markFailed, { entryId })
      return null
    }

    let transcript: Transcript | null = null
    try {
      const blob = await ctx.storage.get(job.audioId)
      if (!blob) {
        console.error("[journal] audio file is missing; entry", entryId)
      } else {
        const audio = bytesToBase64(new Uint8Array(await blob.arrayBuffer()))
        const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ audio }),
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        })
        if (!response.ok) {
          console.error("[journal] transcriber refused; entry", entryId, "status", response.status)
        } else {
          transcript = parseResponse(await response.json())
          if (!transcript) console.error("[journal] transcriber reported no success; entry", entryId)
        }
      }
    } catch {
      console.error("[journal] transcriber call failed; entry", entryId)
    }

    if (!transcript) {
      await ctx.runMutation(internal.journalInternal.markFailed, { entryId })
      return null
    }
    await ctx.runMutation(internal.journalInternal.saveTranscript, {
      entryId,
      text: transcript.text,
      ...(transcript.reportedSec !== undefined ? { reportedSec: transcript.reportedSec } : {}),
    })
    return null
  },
})
