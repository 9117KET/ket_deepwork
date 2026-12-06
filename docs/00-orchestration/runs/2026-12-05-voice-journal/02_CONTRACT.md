# Contract: what the backend offers and the client calls

Both specs build against this file. If something here is wrong or missing, report the gap in
your final message; do not change the contract on your own.

## Who owns which file

| Spec 01 (backend) | Spec 02 (client) |
|---|---|
| `convex/schema.ts` (two tables added, nothing else touched) | `src/domain/journalModes.ts`, `journalRecorder.ts`, `journalExport.ts`, `journalDays.ts` and their tests |
| `convex/_shared/journalAccess.ts`, `convex/_shared/journalRules.ts` and their tests | `src/storage/journalOutbox.ts` and its test |
| `convex/journal.ts`, `convex/journalInternal.ts`, `convex/journalTranscribe.ts` | `src/services/journalService.ts`, `src/hooks/useJournal.ts`, `src/hooks/useVoiceRecorder.ts` |
| `convex/journal.test.ts` | `src/components/journal/*`, `src/pages/JournalPage.tsx` |
| `convex/_generated/api.d.ts` (new module lines only) | `src/App.tsx` (one lazy route), `src/components/planner/DayPlanner.tsx` (mount the mic button only), `src/components/layout/AppSidebar.tsx` and the account menu's item list (one "Journal" item each) |
| `CLAUDE.md`, `.env.example`, `docs/DEPLOYMENT.md` | `src/pages/PrivacyPage.tsx`, `e2e/journal-guest.spec.ts` |

Neither spec edits a file in the other column. `src/domain/navActive.ts` belongs to spec 02.

## Shared rules (both sides use the same numbers)

`convex/_shared/journalRules.ts` is pure (no Convex imports) so the client may import it, as the
client already imports `convex/_shared/challengeReminders`. Spec 01 writes it; until integration
spec 02 keeps its own copy of the constants it needs in `src/domain/journalRecorder.ts` and says
so in its report.

| Name | Value | Meaning |
|---|---|---|
| `JOURNAL_MODES` | `"capture" \| "slipped" \| "work" \| "goodThings" \| "weekly"` | the five modes |
| `MAX_ENTRY_SEC` | 600 | a recording stops itself here |
| `DAILY_ALLOWANCE_SEC` | 1800 | audio transcribed per account per UTC day |
| `TRANSCRIBE_MAX_BYTES` | 8 * 1024 * 1024 | above this an entry is held (`tooLarge`); provisional until the iPhone file is measured |
| `UPLOAD_CEILING_BYTES` | 25 * 1024 * 1024 | above this the upload is refused and deleted |
| `MAX_HELD_ENTRIES` | 20 | held entries per account before a new one is refused |
| `MAX_ATTEMPTS` | 3 | automatic transcription tries per run |
| `STALE_TRANSCRIBING_MS` | 10 * 60 * 1000 | after this a `transcribing` entry may be retried |
| `MAX_TEXT_CHARS` | 50000 | longest entry text accepted |
| `MAX_CLIENT_ID` | 64 | longest `clientId` |

## Public functions (`convex/journal.ts`)

The caller is always derived from the session. No function takes a user id.

| Function | Kind | Args | Returns |
|---|---|---|---|
| `access` | query | `{}` | `{ allowed: boolean, secondsLeftToday: number }`. Signed out or not on the list: `{ allowed: false, secondsLeftToday: 0 }`, never a throw (the UI uses it to hide the button) |
| `list` | query | `{ paginationOpts }` | the standard `.paginate()` result whose `page` is `EntryView[]`, newest first by `recordedAt` |
| `generateUploadUrl` | mutation | `{}` | `string` |
| `createVoiceEntry` | mutation | `{ clientId: string, storageId: Id<"_storage">, durationSec: number, mode, date: string, recordedAt: number, cutShort?: boolean }` | `{ entryId: Id<"journalEntries">, status: "transcribing" \| "held" \| "ready" \| "failed" }` (an existing `clientId` returns that entry's id and current status, and the newly uploaded duplicate file is deleted) |
| `createTypedEntry` | mutation | `{ clientId: string, text: string, mode, date: string, recordedAt: number }` | `{ entryId }` |
| `updateText` | mutation | `{ entryId, text: string }` | `null` |
| `remove` | mutation | `{ entryId }` | `null` (deletes the entry and its audio file) |
| `retryTranscription` | mutation | `{ entryId }` | `{ status: "transcribing" \| "held" }` |

`EntryView` (exactly these fields, nothing else):

```ts
{
  _id: Id<"journalEntries">
  clientId: string
  date: string            // local ISO day the device gave
  recordedAt: number      // ms
  mode: JournalMode
  source: "voice" | "typed"
  status: "transcribing" | "ready" | "failed" | "held"
  heldReason?: "allowance" | "tooLarge"
  text: string            // "" until transcribed
  durationSec?: number
  cutShort?: boolean
  updatedAt: number
  hasAudio: boolean       // true while the audio file is still stored
}
```

Never returned: `userId`, `audioId`, `attempts`, anything from the provider.

## Refusals

- Signed out: a plain `Error("Not authenticated")`, the project's one exception.
- Every other expected refusal: `ConvexError({ code, message })`.
  - `code: "journal"`: can be shown as is, and a retry later may succeed.
    - "The journal isn't open for this account yet"
    - "Not one of your entries" (also for an id that does not exist)
    - "This entry can't be transcribed again yet"
    - "Too many recordings are waiting. Delete one or wait until tomorrow."
    - text or field validation sentences (empty text, text too long, bad date, bad `clientId`)
  - `code: "journalPermanent"`: retrying the same upload can never succeed.
    - "That file isn't an audio recording"
    - "That recording is too large to keep"
    - "That recording belongs to another entry" (the file is **not** deleted in this case)

The client shows `data.message`, as `challengeErrorMessage` does.

## Amendment 1 (2026-12-05, after report 01 round 1): refusals that must delete a file are returned, not thrown

A Convex mutation that throws commits nothing, so "delete the file, then throw" deletes nothing.
`createVoiceEntry` therefore **returns** these refusals, so the delete commits:

```ts
type CreateVoiceResult =
  | { entryId: Id<"journalEntries">; status: "transcribing" | "held" | "ready" | "failed" }
  | { refused: true; code: "journal" | "journalPermanent"; message: string }
```

| Case | Result | File |
|---|---|---|
| File row missing | returned, `journalPermanent`, "That file isn't an audio recording" | n/a |
| Content type not `audio/*` | returned, `journalPermanent`, same sentence | deleted |
| Over `UPLOAD_CEILING_BYTES` | returned, `journalPermanent`, "That recording is too large to keep" | deleted |
| Storage id held by another entry | returned, `journalPermanent`, "That recording belongs to another entry" | **kept** |
| Would be the 21st held entry | returned, `journal`, "Too many recordings are waiting. Delete one or wait until tomorrow." | deleted (the device still has its copy) |

Everything else still throws as before: signed out, not listed, and argument validation (bad
`clientId`, date, mode, `recordedAt`). The client treats a returned refusal exactly as it would
the thrown one with the same code: `journalPermanent` marks the outbox item `refused`; `journal`
leaves it `complete` with the sentence as `lastError`.

Also settled by report 01:
- "Past the allowance" means the day's usage is already at or above `DAILY_ALLOWANCE_SEC` when
  the entry arrives, which is what `secondsLeftToday === 0` shows. A recording that starts with
  time left is transcribed whole.
- The upload `POST` must carry an `audio/*` `Content-Type`. The client stores the recorder's
  `mimeType` on the outbox item and sends it; a blob rebuilt from chunks without its type would
  be refused.
- `secondsLeftToday` is computed on the server's clock and an open subscription does not re-run
  at UTC midnight. Known, accepted for slice 1: the next write refreshes it.

## Server behaviour the client relies on

- `createVoiceEntry` is idempotent on `(caller, clientId)`.
- Inside the allowance and under `TRANSCRIBE_MAX_BYTES`: status `transcribing`, and the text
  arrives through the `list` subscription.
- Past the allowance: `held` with `heldReason: "allowance"`. Over `TRANSCRIBE_MAX_BYTES`: `held`
  with `"tooLarge"`. Nothing is sent to the transcriber. The audio is kept.
- `retryTranscription` accepts a `failed` entry, a `held` entry, and a `transcribing` entry older
  than `STALE_TRANSCRIBING_MS` (by `updatedAt`); anything else is "This entry can't be transcribed
  again yet". A held entry that is still past the allowance stays `held`.
- When a transcript is saved the audio file is deleted and `hasAudio` becomes false.
- An empty transcript is saved as `ready` with the text "Nothing was heard in this recording."

## Environment variables (Convex deployment)

`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`, `JOURNAL_EMAILS` (comma-separated; unset means
nobody). Neither builder sets or reads a real value. Tests set fake ones in `process.env`.

## The client's call path until integration

The generated `api` gains `journal` only when spec 01's `convex/_generated/api.d.ts` change is
merged. So that spec 02 can typecheck alone, `src/services/journalService.ts` builds its
references with `makeFunctionReference` from `convex/server` (for example
`makeFunctionReference<"query", {}, JournalAccess>("journal:access")`), with the argument and
return types written from this file. The supervisor swaps them for `api.journal.*` at
integration. Keep every reference in that one file so the swap is one edit.
