# Spec 01: journal backend

*Run:* `docs/00-orchestration/runs/2026-12-05-voice-journal/` · *Builder:* builder ·
*Worktree:* yes · *Time box:* 90 minutes of agent work

## Goal

The Convex side of the voice journal exists and is proven by tests: two tables, an access rule
that lets only listed accounts in, functions to create, list, edit, retry and delete one's own
entries, an upload path for audio, a daily allowance, and a Node action that sends the audio to
Cloudflare Workers AI, saves the transcript and deletes the audio. Nothing is deployed.

## Inputs (read all of these first)

- `02_COMMON.md` in the run folder: setup, commands, hard rules. Do its first steps first.
- `02_CONTRACT.md` in the run folder: the exact function names, shapes, constants and refusal
  sentences. It is binding.
- The feature record (path in `02_COMMON.md`): sections 1, 2, 2a and "Step 0 results".
- `CLAUDE.md` and `convex/_generated/ai/guidelines.md` in your worktree.
- `convex/challenges.ts`: the house pattern for `getAuthUserId`, `fail()`, `userEmail`,
  `isAdminEmail` (exact-match rule and its comment, lines near 268 to 292).
- `convex/email.ts` and `convex/reminders.test.ts`: how a `"use node"` action is written and
  tested here.
- `convex/challengesMulti.test.ts` lines 1 to 45: how tests make users and identities.
- `~/.claude/skills/secure/SKILL.md` and, from `~/.claude/skills/secure/references/`,
  `seven-doors.md`, `checklist.md`, `platforms.md` (Convex part), `money.md`,
  `secrets-supply-chain.md`. Check ids you must cover: D1 to D7; AC1, AC2, AC4, AC7, AC9, AC11,
  AC12, AC13, AC14, AC16; IN1, IN4, IN5, IN7, IN15 to IN18; DB1 to DB13, DB15 to DB20; MO10 to
  MO13, MO16 to MO23; SE1 to SE3, SE5 to SE8; LG2, LG4 to LG6; PR1 to PR3.
- ECC reference skills, as advice only: `ecc:tdd-workflow`, `ecc:api-design`.

## Deliverables (exact paths)

- `convex/schema.ts`: add `journalEntries` and `journalUsage` as the record's *Data* section
  describes (indexes `by_user_and_recordedAt`, `by_user_and_clientId`, `by_audioId`;
  `by_user_and_day`). Add nothing else and change no existing table.
- `convex/_shared/journalRules.ts`: the constants in the contract, plus pure helpers
  (`utcDay(ms)`, `isStaleTranscription(entry, now)`, `clampDurationSec`, `isIsoDate`,
  `isJournalMode`). No Convex imports. `convex/_shared/journalRules.test.ts` beside it, written so
  `npm test` picks it up the way it picks up the other `_shared` tests (check how they are run
  and say which command runs yours).
- `convex/_shared/journalAccess.ts`: `isJournalEmail(email)`: the stored email must equal an
  entry of `JOURNAL_EMAILS` exactly; entries are trimmed and lower-cased; unset or empty means
  nobody. Same rule and same reasoning as `isAdminEmail`.
- `convex/journal.ts`: the eight public functions in the contract. One helper,
  `requireJournalUser(ctx)`, runs first in every function except `access`.
- `convex/journalInternal.ts`: `forTranscription` (internalQuery), `saveTranscript`,
  `markFailed` (internalMutations), and whatever else the action needs. Internal only.
- `convex/journalTranscribe.ts`: `"use node"`, one `internalAction` `run({ entryId })`.
- `convex/journal.test.ts`: the tests below.
- `convex/_generated/api.d.ts`: add the import and map lines for the new modules by hand, in
  the file's existing alphabetical pattern. Do not run codegen against a deployment.
- `CLAUDE.md`: a section "Voice journal" under *Architecture* (what it is, the rules, tables,
  functions, env vars, tests), in the document's existing voice; the new route in "Routing"; and
  a new top-level section "Security" holding only the journal's access matrix rows, its secrets
  by name, its paid call with the allowance and the Cloudflare Free plan as the spend cap, and a
  pointer to `docs/SECURITY_BASELINE.md` for the rest. Also add the three env vars under
  "Environment".
- `.env.example`: the three server env var names as comments (they live in the Convex
  dashboard, not in `.env`).
- `docs/DEPLOYMENT.md`: a short section "Shipping the voice journal": backend first, the three
  env vars per deployment, the Cloudflare token's permissions (Workers AI Read and Edit), keep
  the Cloudflare account on the Free plan because that is the spend cap, how to switch the
  feature off (unset `JOURNAL_EMAILS`), the rollback.

## Behaviour to build (beyond the contract)

1. `createVoiceEntry`, in this order: require the user; validate args (`clientId` 1 to 64 chars
   of `[A-Za-z0-9_-]`, ISO date, known mode, `recordedAt` a finite number not more than a day in
   the future); look up `(user, clientId)` and, if found, delete the new file when its id differs
   from the entry's `audioId` and return the existing entry; read the file's row in `_storage`
   (missing → `journalPermanent` "That file isn't an audio recording"); refuse a storage id held
   by another entry **without deleting it**; content type not starting `audio/`, or size over
   `UPLOAD_CEILING_BYTES` → delete the file, `journalPermanent`; decide `transcribing` or `held`
   (allowance, then size); for `held`, refuse past `MAX_HELD_ENTRIES` (code `journal`, and the
   file is deleted, because the client still has its copy in the outbox); insert; for
   `transcribing`, add the clamped `durationSec` to `journalUsage` in the same mutation and
   `ctx.scheduler.runAfter(0, internal.journalTranscribe.run, { entryId })`.
2. The action: load through `forTranscription` (returns null unless the entry is `transcribing`
   and has audio); `ctx.storage.get`; base64; `POST
   https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/openai/whisper-large-v3-turbo`
   with `Authorization: Bearer {CLOUDFLARE_AI_TOKEN}` and body `{ "audio": "<base64>" }`. On
   `success` with `result.text`: `saveTranscript({ entryId, text, reportedSec })`, then
   `ctx.storage.delete`. On any failure (missing env var, non-200, `success: false`, thrown
   fetch): `markFailed`, which increments `attempts` and, below `MAX_ATTEMPTS`, reschedules the
   action with a growing delay (30 s, then 2 min), otherwise sets `failed`. The audio is kept.
3. `saveTranscript`: sets `text` (trimmed; empty becomes "Nothing was heard in this
   recording."), `status: "ready"`, clears `audioId`, sets `durationSec` to the reported length
   when it is a positive finite number, and corrects `journalUsage` by the difference between
   the reported length and what was reserved (never below zero). Text longer than
   `MAX_TEXT_CHARS` is cut at that length.
4. `retryTranscription`: owner only; per the contract. A retry that goes to `transcribing`
   reserves the allowance again only if the entry's seconds are not already counted for today's
   UTC day (keep it simple and correct: store on the entry which `day` its seconds were reserved
   under, and say in the report how you handled it).
5. `remove`: owner only; deletes the audio file if any, then the entry. Usage is not refunded.
6. `updateText`: owner only; only when `status` is `ready`, `failed` or `held` is the text
   editable (a `transcribing` entry would be overwritten by the transcript: refuse it with a
   sentence); 1 to `MAX_TEXT_CHARS` characters after trimming.
7. `list`: `by_user_and_recordedAt`, `order("desc")`, `.paginate()`; map every row to
   `EntryView`. `numItems` above 50 is treated as 50.
8. `access`: no throw. `secondsLeftToday` is `max(0, DAILY_ALLOWANCE_SEC - used)` for the
   caller's current UTC day.
9. Logging: `console.error` may carry the entry id and an HTTP status. Never the text, never the
   audio, never the response body, never an env value.

## Acceptance criteria (each one checkable by a scout)

1. `npm run test:convex` passes, including the pre-existing suites, with a new
   `convex/journal.test.ts`; `npm test` passes; `npm run lint` is clean; `npx tsc -b` is clean.
2. Signed out: every public function except `access` throws "Not authenticated" and writes
   nothing; `access` returns `{ allowed: false, secondsLeftToday: 0 }`.
3. Signed in but not listed, and again with `JOURNAL_EMAILS` unset: every public function except
   `access` throws the code `journal` sentence "The journal isn't open for this account yet";
   no upload URL is returned; nothing is written. An email that differs only by case or by a
   leading space from a listed one is not listed.
4. Two listed users, each with an entry: B cannot `updateText`, `retryTranscription` or `remove`
   A's entry by its real id ("Not one of your entries", A's entry unchanged), and B's `list`
   holds none of A's.
5. Happy path with a mocked `fetch`: upload a small audio blob, `createVoiceEntry` returns
   `transcribing`, running the scheduled functions leaves the entry `ready` with the mocked
   text, `hasAudio` false, and no `_storage` row for the file. The mocked `fetch` was called once
   with the Cloudflare URL, a bearer header, and a JSON body whose `audio` is base64.
6. The same `clientId` sent twice makes one entry and one transcription call.
7. A claimed `durationSec` of 1 with a reported duration of 600 leaves `journalUsage` at 600
   for the day.
8. Past the allowance: the entry is `held` with `heldReason: "allowance"`, `fetch` is never
   called, the audio still exists. The 21st held entry is refused with the contract's sentence.
9. A file over `TRANSCRIBE_MAX_BYTES` and under the ceiling is `held` with `"tooLarge"`. (Do not
   allocate megabytes in a test if the `_storage` size can be arranged another way; say how you
   did it.)
10. A non-audio content type is refused with `journalPermanent` and the file is gone. A storage
    id already held by another entry is refused with `journalPermanent` and **the file still
    exists**.
11. Provider failure: a 500 three times leaves the entry `failed`, `attempts` 3, audio still
    stored; `retryTranscription` then succeeds with a 200 and the entry becomes `ready`. A
    missing `CLOUDFLARE_AI_TOKEN` fails the same way without calling `fetch`.
12. Stale: `retryTranscription` on a `transcribing` entry is refused before
    `STALE_TRANSCRIBING_MS` and accepted after it (use fake timers or set `updatedAt` directly).
13. `remove` deletes the entry and its audio file. `updateText` changes the text of a `ready`
    entry and refuses an empty one and a `transcribing` one.
14. Typed entry: `createTypedEntry` makes a `ready`, `source: "typed"` entry, idempotent on
    `clientId`, and consumes no allowance.
15. No leak: after journal entries exist, the results of `api.challenges.adminListChallenges`
    (as an admin) and a challenge `dayCards`/`dayView` read carry no journal field or text
    (assert on the serialized result not containing the entry text), and nothing in
    `convex/journal*.ts` writes to `plannerDays`, `challengeDays` or `userSettings`.
16. `EntryView` carries exactly the contract's fields: a test asserts the key set, and that
    `userId`, `audioId` and `attempts` are absent.
17. `api.journalInternal` and `api.journalTranscribe` expose nothing (their functions are
    registered with `internal*`); a test or a type-level note shows it.
18. A grep of `convex/journal*.ts` shows no `console.log`, and every `console.error` argument is
    an id, a status code or a fixed string.
19. `CLAUDE.md`, `.env.example` and `docs/DEPLOYMENT.md` are updated as listed, with no secret
    value and no account id anywhere.

## Constraints

- `02_COMMON.md` hard rules apply. Project rules from `CLAUDE.md` apply.
- Follow `convex/_generated/ai/guidelines.md`: validators on every function, `withIndex` not
  `filter`, bounded reads, `"use node"` only in the action file, no `ctx.db` in the action.
- Additive only: no existing table, index, function or test is changed. If an existing test
  must change, stop and report why.
- No count by `.collect().length` over an unbounded set. Counting held entries may read at most
  `MAX_HELD_ENTRIES + 1` rows through an index (add an index if you need one, and say so).

## Out of scope

- Any client file. Classification, titles, search. A sweep of unreferenced uploads. Encryption
  at rest. Rate limiting beyond the allowance and the held cap.

## Verification the builder must run

- `npm run lint`, `npm test`, `npm run test:convex`, `npx tsc -b`, `npx vite build`.
- The `/secure` checks named under *Inputs*: for each id, pass with file and line or test name,
  a finding in the `F1 | severity | check | where | what an attacker can do | fix | state`
  format, or "not run" with the reason.
- A pattern grep of your diff for secrets (tokens, keys, `Bearer ` followed by a literal).

## Report to

Your final message, per `02_COMMON.md`.
