# Report 01, round 3: journal backend (last FIX round)

All four items are done and every check passes: 502 unit tests, 343 Convex tests, lint and the three typechecks.

**Worktree:** `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\agent-a8fd1fd6942d40f2a`, branch `worktree-agent-a8fd1fd6942d40f2a`, base `6fedde7`. Nothing is committed, pushed or deployed, and nothing called a Convex deployment or Cloudflare.

## Fixes applied
- **Fix 1: done.**
  - **Mechanism:** two optional fields on `journalEntries`, `manualRetryDay` (the UTC day) and `manualRetries` (the count that day). The cap is `MAX_MANUAL_RETRIES_PER_DAY = 3` in `convex/_shared/journalRules.ts`. The change is additive.
  - **Rule:** `retryTranscription` checks the cap only once it has decided the retry would schedule a run. On that day, if the count is already 3 or more, it throws code `journal` with "This entry can't be transcribed again yet" and schedules nothing. Otherwise it sets the day and the count + 1 together with the run.
  - **Held retries:** a retry that ends `held` returns before the cap check, so it is not counted.
  - **What the cap means:** each counted retry starts a fresh run of up to 3 automatic tries. One entry can therefore reach the provider at most 9 times a day through Try again.
  - **Tests:**
    - "Try again sends one entry at most three times a UTC day; the fourth is refused and sends nothing": 3 retries of a `failed` entry each schedule a run, with fetch calls going 3, 6, 9. The 4th is refused, fetch stays at 9, and no scheduled function is pending. On 6 Dec a retry is accepted and the entry ends `ready`.
    - "a retry that ends held does not count against the cap": `manualRetries` stays 2 and fetch is not called.
- **Fix 2: done.** Test "two overlapping runs on one entry: ready once, usage corrected once, file gone, neither throws":
  - A stubbed `fetch` holds both calls at the provider until both have arrived, then answers both with a 200 and 45 s. Without real overlap the test would hang, not pass.
  - Both `t.action(internal.journalTranscribe.run)` calls settle as fulfilled.
  - The entry is `ready` with `durationSec` and `usageSec` at 45, `journalUsage` goes 30 → 45 (corrected once, not 60), the file is gone, and there is one entry.
  - No code change was needed: the second `saveTranscript` finds the entry no longer `transcribing` and does nothing.
- **Fix 3: done.** Test "a failed entry whose audio is gone cannot be retried, but can still be edited and removed": the retry is refused with code `journal` and "This entry can't be transcribed again yet", with no fetch. `updateText` then works with the status still `failed`, and `remove` returns null and leaves no rows.
- **Fix 4: done.**
  - `docs/DEPLOYMENT.md`:
    - The switch-off paragraph now says `access` answers `allowed: false` and every other journal function refuses.
    - Step 1 cites [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), read 2026-12-05, with the quote, 10,000 Neurons a day, and 46.63 neurons per audio minute.
  - `CLAUDE.md`:
    - The Security › Paid calls row carries the same source and figures, plus the manual retry cap.
    - A new Security › Uploads paragraph says an upload whose `createVoiceEntry` call throws (bad fields, signed out, not listed) is left in storage like any other unattached upload, with no sweep in slice 1.
    - The Voice journal › Try again bullet states the cap and the missing-audio behaviour.

## Files changed this round
- `convex/schema.ts`: `manualRetryDay` and `manualRetries` added, both optional.
- `convex/_shared/journalRules.ts`: `MAX_MANUAL_RETRIES_PER_DAY` added.
- `convex/_shared/journalRules.test.ts`: the constant is asserted.
- `convex/journal.ts`: the cap in `retryTranscription`.
- `convex/journal.test.ts`: four new tests. The `EntryView` test also asserts the two new fields never leave the server.
- `CLAUDE.md`
- `docs/DEPLOYMENT.md`

## Verification (final run, after the last edit)
- `npm run lint`: exit 0
- `npx tsc -b`: exit 0
- `npx tsc -p convex/tsconfig.json --noEmit`: exit 0
- The test files typechecked with the scratch config: exit 0
- `npm test`: "Tests 502 passed (502)"
- `npm run test:convex`: "Test Files 26 passed (26) · Tests 343 passed (343)". That is 339 from round 2 plus the 4 new tests; `convex/journal.test.ts` now has 44.

## Findings
F2, F3 and F4 stay open as Low, as accepted. F1 is closed except for the sweep of unattached uploads, which stays out of scope.

## Open questions
None.

