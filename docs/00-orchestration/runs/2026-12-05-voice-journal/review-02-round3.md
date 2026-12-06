# Review 02, round 3: journal client

**Verdict: APPROVE.** Applied to the integration tree as `patch-02.patch`.

| Round | Verdict | Why |
|---|---|---|
| 1 | FIX | Nine items (`review-02-round1.md`): microphone without a visible recorder, wrong-account upload, silent chunk loss, cross-tab recovery, missing tail, late recovery, one bad item blocking the rest, copy, tests. |
| 2 | FIX | Check 02 round 2 confirmed six fixed; four cross-tab edges left: account check against the server, recovery read order, a bound on the lock wait, a missing tail marked cut short. |
| 3 | APPROVE | All four closed with tests. No scout re-check of round 3 (the round limit); the supervisor ran the merged suites instead. |

## What the supervisor read and ran

- Read in full: `src/hooks/recordingSession.ts` (round 2), `src/storage/journalOutbox.ts`, `src/hooks/useJournal.ts`, `src/hooks/journalGate.ts`, `src/hooks/useVoiceRecorder.ts` (round 1).
- On the merged tree: lint 0; `npx tsc -b` 0; `npx tsc -p convex/tsconfig.json --noEmit` 0; `npm test` 43 files, 605 passed; `npm run test:convex` 26 files, 343 passed; `npx vite build` main chunk 196.86 kB gzip (baseline 198.09).

## Integration changes made by the supervisor

- `src/services/journalService.ts`: header comment corrected. The references stay built by name (`makeFunctionReference`) rather than swapped for `api.journal`: the swap would pull the generated types through every caller for no change in behaviour. Names and shapes were checked against `convex/journal.ts` by check 02 round 1 ("no mismatch").
- `src/domain/journalContract.test.ts` (new): pins the client's copy of the shared numbers and modes to `convex/_shared/journalRules.ts`.

## Open, recorded

- An upload stopped by the account check after the POST leaves an unattached file on the server (no sweep in slice 1).
- When the tail is missing, the sheet's "cut short at m:ss" shows the time Stop was pressed; the stored length is the shorter, true one.
- The re-run timer has no unit test. The IndexedDB outbox is proven only in the Chromium e2e harness.
- Not testable here: iPhone Safari (MP4, Web Locks, wake lock, screen lock), and the signed-in path against a real backend.
