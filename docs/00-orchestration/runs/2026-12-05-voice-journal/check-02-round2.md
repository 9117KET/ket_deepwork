Round 2 re-check of spec 02. Nothing is newly broken, but items 2, 4 and 9 are only partly fixed, and none of the nine is NOT FIXED. Everything below is from reading the code. I ran no servers or Playwright.

**A. Counts**
- `npx eslint .` printed no problems.
- `npx tsc -b` printed no errors.
- `npx vitest run`: 42 files and 593 tests passed.

**PARTLY**

- **Item 2, account only sent under its owner. Fixed in this tab, with one cross-tab gap.**
  - `sessionUser.ts` is set in a `useLayoutEffect` in `AuthContext.tsx` (about line 59). Layout effects run before the child passive effects that start the uploader (`useJournalUploader`, `useJournal.ts:341`), so it is set before any upload can start.
  - `signOut` clears it before `convexSignOut` and restores it if that throws. `uploadOutbox` re-checks `currentUserId()` before the URL call, the POST and `createVoiceEntry` (`journalOutbox.ts:533,535,538`). `runJournalUpload` (`useJournal.ts:308`) refuses a caller who isn't the signed-in user.
  - Page load with an existing session: the id stays null until `users.currentUser` answers, so nothing uploads until then. Nothing is lost, because the outbox keeps the items. A token refresh with the same user leaves the id unchanged.
  - Remaining hole: the id follows the `currentUser` query, not the token. Convex Auth shares the token through localStorage across tabs. If tab 2 signs out and signs in as B, tab 1 swaps to B's token. For a short window tab 1 still holds A's id, so a pass for A's item can go out under B's token.
  - The doc comment in `sessionUser.ts` claims it is "never ahead of the token". The real gap runs the other way, and it needs two tabs and a few seconds.
  - No test covers `AuthContext` or `sessionUser`. The only test is `uploadOutbox` with a faked `currentUserId` (`journalOutbox.test.ts:435,464,482`).
- **Item 4, other tab never touches a live recording. Fixed in the same tab, with a rare cross-tab race and two start() hangs.**
  - Same tab: `liveHere` is set before `outbox.start` and cleared only in the `finally` of `complete()` (`recordingSession.ts:369`). So recovery cannot touch its own live item.
  - The lock is freed in the `finally` of `complete()`, which wraps every error exit. `holdLiveLock` returns null and `heldLiveIds` returns null on a browser without Web Locks. `lockManager()` also checks that `query` exists.
  - Race: `uploadPass` takes the `heldLiveIds()` snapshot, then lists items (`useJournal.ts:288`). Another tab can take its lock and create its item between the two. Recovery then sees the item as unheld. With `chunkCount` 0 it removes the item (`journalOutbox.ts:427`). With chunks it marks the item complete and cut short. The window is milliseconds.
  - Hang 1: `holdLiveLock` has no timeout, and `start()` awaits it with the microphone already open (`recordingSession.ts:226`). If `locks.request` never settles, the mic stays on. A close during that wait only sets `cancelled`.
  - Hang 2: if `locks.request` throws synchronously inside the Promise executor, `start()` rejects before `abandon()`. The stream and the id are left behind, and it is an unhandled rejection. The spec says request returns a rejected promise, so this is unlikely.
- **Item 9, tests. Only partly done.**
  - There is no test of `createIndexedDbOutbox` against a real or fake IndexedDB. `fake-indexeddb` is not in `package.json` and the test file never calls `createIndexedDbOutbox`. Every outbox test runs on the in-memory outbox, so the IndexedDB code path (transactions, `seq`, `chunkRange`) is unexercised in unit tests.
  - The re-run timer in `useJournal.ts` has no test.
  - `AuthContext` and `sessionUser` have no test (see item 2).

**FIXED, each checked in the code**

- **Item 1, mic never on without a visible recorder.**
  - A cancel is checked after every await: `recordingSession.ts:210`, `221`, `227` and `240`. After `createRecorder` and `rec.start` failures call `abandon()`.
  - `abandon()` stops the tracks, removes the item, frees the lock and dispatches `reset`.
  - A second `start()` is ignored unless the phase is `idle`.
  - StrictMode is safe. The mount effect only sets `mountedRef`. Start comes from a button, not an effect. The first cleanup sees a null session, and the second mount sets `mountedRef` back to true.
  - Tests at `recordingSession.test.ts:146`, `162`, `178` and `202` assert the outcome: no tracks live, no recorder, no item, lock freed.
- **Item 3, failed chunk write.**
  - After `writeFailed`, nothing is queued (`:254`) or written (`:258`).
  - `durationSec` is `storedSec`, the elapsed time at the last chunk that was written (`:361`). It is not wall-clock time, so it matches the stored audio. `markComplete` takes the max with the item's own value, which is the same number.
  - The reducer gets `saved` with `deviceFull: true` and `keptSec`. `RecordSheet.tsx:172` shows the "ran out of room" sentence. `RecordSheet.tsx:180` hides the "Everything up to the cut is kept" line in that case.
  - If the first write fails, the item is removed and the sheet says nothing was kept (`:353`).
  - Tests at `recordingSession.test.ts:310` and `333` are real.
- **Item 5, tail and bounded wait.**
  - `finished` is a one-way latch. `finish()` runs once, whether it comes from `onstop` or the 2000 ms timer.
  - `ondataavailable` is blocked after `finished`. Chunks already queued run before `complete()` because they share the queue.
  - A chunk that arrives after the timeout is dropped, and the item is still marked as not cut short. The tail is then missing without a flag. This only happens when a browser delays `stop` by more than 2 seconds.
  - Tests at `recordingSession.test.ts:255`, `276` and `296` are real.
- **Item 6, re-run timer.**
  - `useJournal.ts:327-335` clears any earlier timer before setting a new one, so timers do not pile up.
  - It reads `sessionUserId()` when it fires, so it never runs for a signed-out or old user.
  - It repeats every `STALE_RECORDING_MS` plus 1 second (16 seconds) only while some item is `recording` and left alone. That includes the tab's own live recording, and it stops once the item completes.
  - No test.
- **Item 7, pass-ending versus item-level failures.**
  - `PASS_ENDING` (`journalOutbox.ts:458`) accepts both `'` and `’`.
  - The backend sends an ASCII apostrophe in `NOT_OPEN` (`convex/journal.ts:60`) and the exact `TOO_MANY_HELD` sentence at line 63. Both match.
  - A returned `journal` refusal always ends the pass (`:551`).
  - A thrown `journal` error with an unknown message is item-level: `setError`, then `continue`.
  - A production `Server Error` for a signed-out call becomes "Something went wrong", which does not match. Each item then fails on its own and `sameAccount` stops the pass anyway. This is harmless.
  - Tests at `journalOutbox.test.ts:326`, `341`, `356`, `390` and `588` are real.
- **Item 8, copy.** `RecordSheet.tsx:170-176` says "Saved on this device" and then "Sending…" or "when you're back online". I did not re-audit the privacy page copy.

**`remove(` call sites in `src`**
- `recordingSession.ts:178`: a cancelled start; the item was just created and never recorded.
- `recordingSession.ts:354`: completion, after the queue has drained and the item holds zero chunks.
- `journalOutbox.ts:427`: recovery, item not live and `chunkCount` 0 (see the race in item 4).
- `journalOutbox.ts:528`: upload, a `complete` item whose blob is 0 bytes.
- `journalOutbox.ts:570`: upload, only after `createVoiceEntry` resolved without a refusal.
- `OutboxRow.tsx:95`: user-initiated, from a UI row. I did not read what guards it.

**Regressions**
- There is no `console.*` and no logging of audio or text in the rewritten files.
- No `role="status"` was added. The two in `DayPlanner.tsx:846` and `854` are not in the diff against `6fedde7`.
- The dev harness route is guarded by `import.meta.env.DEV` in `App.tsx:29`.

**D. Files outside spec 02's column**
- `src/contexts/AuthContext.tsx` is declared and its behaviour is unchanged apart from `setSessionUserId`.
- `src/pages/PlannerPage.tsx` changed (+9, a Journal item). The contract's column lists "the account menu's item list" but not this file by name. Probably fine, but flag it.
- `src/domain/navActive.ts` and its test belong to spec 02 per the contract.
- New files not named in the contract, all inside spec 02's remit: `src/hooks/recordingSession.ts` and its test, `src/hooks/journalGate.ts`, `src/storage/sessionUser.ts`, and `e2e/journal-recorder.spec.ts`.
- No `convex/` files were touched.
