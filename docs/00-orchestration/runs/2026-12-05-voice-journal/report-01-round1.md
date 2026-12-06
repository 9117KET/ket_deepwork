# Report 01, round 1: journal backend

**Worktree:** `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\agent-a8fd1fd6942d40f2a`, branch `worktree-agent-a8fd1fd6942d40f2a`, based on `6fedde7` (checked, no reset needed). Nothing is committed, pushed or deployed. I made no call to Convex or Cloudflare. `node_modules` is a junction to the main tree and `.env` was copied; both are gitignored.

**Read first: one known gap.** A refused upload cannot be deleted. In Convex a mutation that throws commits nothing, so "delete the file, then refuse" can never both happen. A delete placed before the throw is rolled back with it. I proved this on convex-test; production behaviour is *to verify* against the Convex docs. So for the refused non-audio file, the file over the ceiling and the 21st held entry, the refusal is correct but the file stays in storage. Two tests named `KNOWN GAP: …` are marked `test.fails` so the gap stays visible; they are the "2 expected fail" below. Details are under *Known gaps*.

## Done
- Two tables: `journalEntries` and `journalUsage`.
- Pure rules and the access rule in `_shared`.
- The eight public functions, three internal functions and the Node action that calls Cloudflare.
- 38 integration tests and 22 unit tests.
- Docs: a "Voice journal" section and a "Security" section in `CLAUDE.md`, the three env var names in `.env.example`, and "Shipping the voice journal" in `docs/DEPLOYMENT.md`.
- The `api.d.ts` lines were added by hand.

## Files
- `convex/schema.ts` (changed): two tables added, nothing existing touched. Beyond the record I added two optional fields, `usageDay` and `usageSec` (the UTC day the seconds were reserved under, and how many), and a fifth index, `by_user_and_status`, for the held count. That count reads at most 20 rows.
- `convex/_shared/journalRules.ts` (new): the contract's constants, `utcDay`, `isIsoDate`, `isJournalMode`, `isValidClientId`, `clampDurationSec`, `isStaleTranscription`, `retryDelayMs`, `transcriptText`, `reportedSeconds`, `bytesToBase64`. No Convex imports.
- `convex/_shared/journalRules.test.ts` (new).
- `convex/_shared/journalAccess.ts` (new): `isJournalEmail`, the same exact-match rule as `isAdminEmail`.
- `convex/_shared/journalAccess.test.ts` (new).
- `convex/journal.ts` (new): the eight public functions, each but `access` starting with `requireJournalUser`, plus the `EntryView` type.
- `convex/journalInternal.ts` (new): `forTranscription`, `saveTranscript`, `markFailed`, plus plain helpers (`usedSeconds`, `addUsage`, `deleteFileIfPresent`).
- `convex/journalTranscribe.ts` (new): `"use node"`, `run({ entryId })`.
- `convex/journal.test.ts` (new).
- `convex/_generated/api.d.ts` (changed): five import lines and five map lines, alphabetical.
- `CLAUDE.md` (changed): the three env vars under Environment; the new top-level "Security" section (journal matrix rows, secrets by name, the paid call with its allowance and the Free plan as the cap, a pointer to `docs/SECURITY_BASELINE.md`); "Voice journal" under Architecture; `/journal` in Routing.
- `.env.example` (changed): the three names as comments.
- `docs/DEPLOYMENT.md` (changed): "Shipping the voice journal".

## Verification
Final run, after the last edit:
- `npm run lint` → exit 0.
- `npx tsc -b` → exit 0.
- `npx tsc -p convex/tsconfig.json --noEmit` → exit 0. This is the deploy gate's typecheck; `tsc -b` does not cover `convex/`.
- The three new test files were also typechecked with a scratch config in the scratchpad → exit 0.
- `npm test` → "Tests 502 passed (502)".
- `npm run test:convex` → "Test Files 26 passed (26) · Tests 335 passed | 2 expected fail (337)". The 2 expected fails are the two `KNOWN GAP` tests.
- `npx vite build` → "built in 2.93s" (the usual chunk-size warning only).

**Flaky suites.** Under full-suite load, `challengeNudges.test.ts` and `challengeReopen.test.ts` sometimes fail:
- With my files: 1 run in 4 had 4 failures.
- With my three test files excluded (`--exclude`): 1 run in 5 still failed ("with EMAIL_DELIVERY=off, nothing is sent").
- Run alone, they pass 6 runs in 6.
- So the flake is not caused by this change. I did not edit those tests.

**Which command runs the `_shared` tests:** `vitest.config.ts` includes only `src/**`, so they run under `npm run test:convex`, like every other `convex/_shared/*.test.ts`. I did not change the config.

**Fetch safety:** in `beforeEach`, `fetch` is stubbed to throw unless a test sets a response. No test can reach Cloudflare.

**Greps:**
- Secret-pattern grep of `git diff` (including untracked files) found one hit: `'Bearer test-token'`, the fake value in the test assertion.
- `dist/` has no `CLOUDFLARE`, `JOURNAL_EMAILS` or `test-token`.
- There is no `console.log` in `convex/journal*.ts`. The 5 `console.error` calls carry a fixed string, `entryId`, and `response.status` once.
- The docs hold no account id or secret (placeholders only).

### Acceptance criteria
1. Pass. The commands above.
2. Pass. Test `signed out › every function but access throws "Not authenticated" and writes nothing`.
3. Pass. Tests under `signed in but not on the list` (not listed; `JOURNAL_EMAILS` unset; `Kin@…` and ` kin@…`). Each asserts code `journal` plus the sentence on all 7 functions, no rows, no usage row, and the file untouched.
4. Pass. Test `two listed users › B cannot edit, retry or delete A's entry…`. A's row is deep-equal before and after, and B's list holds only B's entry.
5. Pass. Test `happy path…`: the URL is exactly the Cloudflare URL with the test account id, `Authorization: Bearer test-token`, and the body keys are `['audio']`. The base64 decodes to the stored bytes, the entry is `ready` with `hasAudio: false`, and the `_storage` row is gone.
6. Pass. Test `the same clientId twice…`: one entry, one fetch call. A re-send after `ready` returns `status: 'ready'` without throwing.
7. Pass. Test `a claimed length of 1 s with a reported length of 600 s…`: usage goes 1 → 600.
8. Pass, but the refused file is not deleted. Test `past the allowance…`: held/allowance, fetch never called, audio kept, the 21st refused with the contract sentence. Whether the 21st upload is deleted is the known gap.
9. Pass. Test `a file over the transcription limit…`. The size was arranged by patching `size` on the `_storage` row: convex-test records the real blob size and no content type, and a one-argument `ctx.db.patch` reaches the system row. Nothing large is allocated.
10. Partly. The refusals pass (test `a non-audio file, a missing file and a file over the ceiling are refused for good…`), and "belongs to another entry, file still exists" passes. "The file is gone" cannot hold (known gap; `test.fails` `KNOWN GAP: a non-audio upload is deleted when refused`).
11. Pass. Tests `a 500 three times…` (failed, attempts 3, audio kept, 3 calls, then retry → ready), `the tries wait 30 s and then 2 min` (fake timers at the boundaries), `a thrown fetch and a success:false body…`, and `a missing CLOUDFLARE_AI_TOKEN…` (0 fetch calls).
12. Pass. Test `a stale transcribing entry: refused before ten minutes, accepted after, not reserved twice`.
13. Pass. Tests `remove deletes the entry and its audio` and `updateText changes a ready entry and refuses empty text and a transcribing entry`.
14. Pass. Test `typed entries › ready at once, idempotent on clientId, and use no allowance`.
15. Pass. Test `admin and challenge reads carry no journal text or field`: `adminListChallenges` as admin, plus `dayCards` and `todayCards`. Their serialized results hold neither the text nor "journal". Test `no journal module writes planner, challenge or settings tables` reads the sources with `import.meta.glob('?raw')`.
16. Pass. Test `EntryView › carries exactly the contract fields…`: exact key sets with and without the optional fields; `userId`, `audioId`, `attempts`, `usageDay`, `usageSec` and `_creationTime` are absent.
17. Pass. Test `internal functions…`: every registered export of `journalInternal` and `journalTranscribe` has `isInternal: true` and no `isPublic`. The `journal` exports are the 8 public ones. At runtime `api` is a proxy, so "is undefined" cannot be asserted.
18. Pass. Test `journal modules log no text…`, plus the grep above.
19. Pass. Docs updated with no secret or account id. One caveat: `docs/SECURITY_BASELINE.md` does not exist in this repo or its git history, so the pointer says so.

### /secure (flags 1, 2, 4, 7, 9, 10, 12, 16)
- **D1:** pass. Responses are `EntryView` only, and the token stays in the Node action.
- **D2:** pass. The key is read only in `journalTranscribe.ts` from `process.env`; there is no `VITE_` var.
- **D3:** pass, in the Convex equivalent: every function checks identity and ownership.
- **D4:** pass. `ownEntry`, plus the two-user test.
- **D5:** pass. No admin function reads the journal.
- **D6:** see the MO checks. Sign-up grants nothing; the journal is allowlist-only.
- **D7:** not applicable; there is no webhook.
- **AC1:** pass. Allowlist deny by default; internal functions use `internal*`.
- **AC2:** pass. `ownEntry` on update, remove and retry; list goes through the caller's index.
- **AC4:** pass. Identity from `ctx.auth.getUserIdentity()`; no user-id arguments.
- **AC7:** finding F2.
- **AC9:** pass. Every rule is on the server.
- **AC11:** pass. One `fail()`; the same answer for missing and someone else's id.
- **AC12:** pass. Two-user test for edit, retry, delete and list. Export runs through `list` on the client.
- **AC13:** pass. Inserts are built field by field; no spread of arguments.
- **AC14:** pass. Status, attempts, usage, `userId` and `audioId` are never taken from the client.
- **AC16:** pass. Matrix rows are in `CLAUDE.md` › Security.
- **IN1:** pass.
- **IN4:** pass. Validators on all 11 functions, plus checks on meaning (clientId, date, mode, `recordedAt`).
- **IN5:** pass. Text ≤ 50,000, clientId ≤ 64, page ≤ 50, upload ≤ 25 MB; no arrays taken.
- **IN7:** not applicable (no SQL); index queries only.
- **IN15:** finding F3.
- **IN16:** pass. Convex storage ids, the 25 MB ceiling, nothing executes.
- **IN17:** pass for authentication; ownership is F2. No download URL is ever issued.
- **IN18:** not applicable (audio, not images).
- **DB1 to DB10, DB12, DB17, DB19:** not applicable (Supabase and Firebase checks).
- **DB11:** not applicable (no Postgres grants). The Convex equivalent is that internal functions are not public: pass, AC 17.
- **DB13:** pass. No public URL is issued; the file is read only by the internal action.
- **DB15:** pass. Every public function authenticates itself.
- **DB16:** pass. Every read filters on the caller's `userId`.
- **DB18:** pass. Identity, validators and owner checks on all 8 public functions.
- **DB20:** pass. Authorisation sits inside each function.
- **MO10:** not applicable to signed-out callers; the per-user allowance and held cap cover the rest.
- **MO11:** not applicable (no IP keying).
- **MO12:** pass. The allowance is in the same transaction, so there is no external store to fail open.
- **MO13:** not applicable (Convex functions, not HTTP).
- **MO16:** pass. Usage is server-side and atomic per mutation.
- **MO17:** not applicable (no free credits; allowlist only).
- **MO18:** finding F4.
- **MO19:** pass. Size, text and page caps.
- **MO20:** pass. Authenticated, asynchronous through the scheduler, 120 s `AbortSignal.timeout` on the fetch.
- **MO21:** not applicable (speech model; no tokens or prompt). Input is capped at 8 MB.
- **MO22:** *to verify*. The cap is the Cloudflare Free plan; only the owner can confirm the account stays on it.
- **MO23:** pass with a caveat. Unsetting `JOURNAL_EMAILS` stops new calls without a deploy. Tries already scheduled still run unless `CLOUDFLARE_AI_TOKEN` is unset too. Both docs say this.
- **SE1:** pass.
- **SE2:** not run as a history scan. I grepped the diff and `dist/` only.
- **SE3:** pass. `.env` is gitignored; `.env.example` has names only.
- **SE5:** pass. The call runs on the server.
- **SE6:** pass. One token, scoped to Workers AI Read and Edit (documented).
- **SE7:** pass. The token is never logged or returned, and errors carry fixed strings.
- **SE8:** not run. No scanner in CI (existing S13).
- **LG2:** pass. `ConvexError` sentences only.
- **LG4:** partly. Transcriber failures are logged with id and status. Refusals and exports are not logged, on purpose (journal privacy).
- **LG5:** pass.
- **LG6:** pass. Fixed strings, an id and a number; no user input.
- **PR1:** pass. The journal is recorded as the most sensitive data, in `CLAUDE.md` and the record.
- **PR2:** pass. No email or text in logs.
- **PR3:** not applicable (no analytics).

### Findings

| # | Severity | Check | Where | What an attacker can do | Fix | State |
|---|---|---|---|---|---|---|
| F1 | Low | DB13/MO19 | `createVoiceEntry` refusals | Refused uploads (non-audio, over 25 MB, the 21st held) stay in storage. Each client retry of a 21st-held recording uploads a fresh copy. Only allowlisted accounts can upload, and today that is one person. | An action wrapper around an internal mutation, a refusal returned instead of thrown, or a sweep of unattached uploads. All three change the contract or the scope. | open |
| F2 | Low | AC7/IN17 | `createVoiceEntry` | An allowed user who learns another user's unattached storage id can attach it as their own entry, or have it deleted through the duplicate-`clientId` path. Ids are unguessable and there is one user today. | Record the uploader per storage id (an uploads table written by `generateUploadUrl` needs the id, which only exists after the POST). Slice 2 or later. | open |
| F3 | Low | IN15 | `createVoiceEntry` | The `audio/*` check trusts the uploader's Content-Type. A non-audio file labelled audio is accepted and sent to Cloudflare, which rejects it; the entry ends `failed`. | Sniff magic bytes in the action. | open |
| F4 | Low | MO18 | allowance | The reservation uses the claimed length. Many 1-second claims sent before their corrections land can overshoot 1,800 s, at most by about 600 s per recording. The Cloudflare Free plan still caps spend. | Reserve `MAX_ENTRY_SEC` up front, or derive the length from file size. | open, by design |

## Open questions
- **The allowance rule.** I read "past the allowance" as held when the day's usage is already at least 1,800 s (matches `secondsLeftToday`), not when usage plus this recording would exceed it. The other reading would hold a 10-minute recording made with 9 minutes left.
- **Content type on upload.** The client's upload POST must send an `audio/*` Content-Type. A blob rebuilt from outbox chunks without its type is refused as `journalPermanent`. Spec 02 needs to know.
- **`access` at UTC midnight.** `access` reads the server clock and takes no date, so an open subscription does not re-run at UTC midnight and keeps showing 0 left until something changes. A `day` argument would fix it, but that is a contract change.
- **`mode` is `v.string()`** in the arguments, so a bad mode gets the sentence "That journal mode doesn't exist" rather than a validator error. The stored field is a literal union. The client's types are unaffected.
- **Auth call.** `requireJournalUser` uses `ctx.auth.getUserIdentity()` + `getUserId(subject)`, the pattern `challenges.ts` actually uses. The spec named `getAuthUserId`.

## Known gaps
- **Refused uploads are not deleted** (AC 10's "the file is gone", and spec behaviour 1 for the non-audio, ceiling and 21st-held cases). It is impossible inside one mutation that throws; see F1. I made no change to the contract.
- **Deviation from spec item 2.** The audio is deleted inside `saveTranscript`, in the same transaction that marks the entry ready, not by the action afterwards. Both happen together, and a late or duplicate run cannot delete a file twice.
- **Retry reservation, how it is handled.** Each entry stores `usageDay` and `usageSec`. A retry on the same UTC day reserves nothing again. A retry on a later day reserves `durationSec` under the new day, and the old day is not refunded. `saveTranscript` corrects the `usageDay` row by `reported − usageSec`, then sets `usageSec` to the reported value. A retry resets `attempts` to 0.
- **True only after integration:** the `/journal` route line and the `/privacy` statement in `CLAUDE.md` (spec 02's files), and the feature record path in `CLAUDE.md` (the record lives in the voice-journal worktree, not here).
- **Untested:** whether an 8 MB file (about 11 MB as base64) goes to Cloudflare in one call. The spike only went to 3.0 MB.

## Suggestions
- A sweep of unattached uploads older than a day (closes F1) on a cron.
- Pass the client's UTC day into `access` so the remaining allowance refreshes at midnight.
- Commit `docs/SECURITY_BASELINE.md`, which `CLAUDE.md` and the record both cite.
- Look at the existing flaky `challengeNudges` and `challengeReopen` tests under full-suite load.

