# Report 01, round 2: journal backend (FIX round)

All six fixes are in and every check is green. `createVoiceEntry` now returns the five file refusals and deletes the file in four of them, so F1 is closed apart from the sweep of unattached uploads, which stays out of scope.

**Worktree:** `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\agent-a8fd1fd6942d40f2a`, branch `worktree-agent-a8fd1fd6942d40f2a`, base `6fedde7`. Nothing is committed, pushed or deployed, and nothing called a deployment or Cloudflare.

## Fixes applied
- **Fix 1: done.** `createVoiceEntry` in `convex/journal.ts` returns `{ refused: true, code, message }` for the amendment's five cases:
  - **File row missing:** returned, nothing to delete.
  - **Not `audio/*`, or no content type:** the file is deleted, then the refusal is returned.
  - **Over the 25 MB ceiling:** the file is deleted, then the refusal is returned.
  - **21st held entry (code `journal`):** the file is deleted, then the refusal is returned.
  - **Belongs to another entry:** returned, and the file is kept.
  - Because the mutation returns instead of throwing, it commits and the delete holds.
  - Signed out, not listed, and bad `clientId`, date, mode or `recordedAt` still throw as before.
- **Fix 2: done.** `CreateVoiceResult` is exported from `convex/journal.ts` and matches the amendment's union. The function now also declares a `returns:` validator built from that same union. The rest of `journal.ts` is unchanged.
- **Fix 3: done.** In `convex/journal.test.ts`:
  - The two `test.fails` KNOWN GAP tests are now ordinary passing tests: "a non-audio upload is deleted when refused" (covers `text/plain` and an empty type) and "the 21st held upload is refused and its file is deleted".
  - New test: "an upload over the ceiling is deleted when refused".
  - Every test that expected a throw for these five cases now asserts the returned `{ refused: true, code, message }`. Those are the 21st-held assertion in "past the allowance…", "a non-audio file, a missing file and a file over the ceiling…" and "a file another entry holds…", which still asserts the file exists.
  - A test helper `made()` narrows the entry branch of the union, so the test file typechecks.
- **Fix 4: done.** The allowance reading is unchanged. New test: "a 600 s recording arriving with 60 s left today is transcribed whole, not held". It ends `ready` with one fetch call and usage at 1,740 + 600 = 2,340 s, and `access` then shows 0 left.
- **Fix 5: done.**
  - In `CLAUDE.md` › Voice journal › Rules, the Refusals bullet now says which refusals are thrown and which five are returned, with their delete behaviour, and why: a throwing mutation commits nothing, so the delete would be rolled back.
  - The Security section's pointer now reads "docs/SECURITY_BASELINE.md (the 2026-11-29 audit; not yet committed on main)".
  - In `docs/DEPLOYMENT.md`, the rollback paragraph now mentions only uploads never attached to an entry, since refused uploads are deleted now.
- **Fix 6: done, unchanged.** The audio is still deleted inside `saveTranscript`, and the `usageDay`/`usageSec` handling is the same.

## Files changed this round
- `convex/journal.ts`
- `convex/journal.test.ts`
- `CLAUDE.md`
- `docs/DEPLOYMENT.md`

## Verification (final run, after the last edit)
- `npm run lint`: exit 0.
- `npx tsc -b`: exit 0.
- `npx tsc -p convex/tsconfig.json --noEmit`: exit 0.
- The test files typechecked with the scratch config `C:\Users\kinlo\AppData\Local\Temp\claude\s\060393207655\scratchpad\tsconfig.journaltests.json`: exit 0.
- `npm test`: "Tests 502 passed (502)".
- `npm run test:convex`: "Tests 339 passed (339)", with no expected-fail tests left. Round 1 had 335 passed and 2 expected fail; the 2 former expected-fails now pass and 2 tests are new. `convex/journal.test.ts` has 40 tests.
- The flaky `challengeNudges` and `challengeReopen` tests did not fail on this run. They are unchanged and, as round 1 showed, they flake without the journal tests too.

## Findings
- **F1:** closed. Refused uploads are now deleted. Only the unattached-upload sweep remains, out of scope.
- **F2, F3 and F4:** still open, all Low, unchanged from round 1.

## Open questions
None new. The contract's remaining notes (the upload must carry an `audio/*` Content-Type, and `secondsLeftToday` does not refresh at UTC midnight) are settled in Amendment 1 and need nothing on the backend.

