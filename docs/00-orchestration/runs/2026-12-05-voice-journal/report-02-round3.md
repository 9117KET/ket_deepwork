# Round 3: spec 02, voice journal client (last round)

All four edges are closed, each with tests, and every check is green.

**Worktree:** `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\agent-ab2b0571f95bb16d9`, branch `worktree-agent-ab2b0571f95bb16d9`. HEAD is still `6fedde7`. Nothing was committed, pushed or deployed, and there is no new dependency. I did not touch the owner's dev server on port 5181.

## Fixes
- **Fix 1: done.** The uploader now asks the server who the caller is before filing an item.
  - `UploadDeps` has a new `serverUserId()`. Its real implementation is `serverUserId` in `src/services/journalService.ts`: a one-shot `convex.query(api.users.currentUser, {})`, which runs on the token in use at that moment.
  - `uploadOutbox` calls it after the POST and immediately before `createVoiceEntry`, for every item. If the answer is not the item's `userId`, the pass stops with `accountChanged` and the item is left untouched. The three cheap `currentUserId()` checks stay.
  - The comment in `src/storage/sessionUser.ts` is corrected. It now says the value can lag the token, because Convex Auth shares the token across tabs, and that the server check is the real guard.
  - Tests in `journalOutbox.test.ts`:
    - "another tab switched the shared token…": `currentUserId` says A, the server says B. `createVoiceEntry` is never called and the item deep-equals its state before the pass.
    - Call order is post → who → create, once per item.
  - One cost: in that case the uploaded file is left on the server without an entry, because the client cannot delete it.
- **Fix 2: done.** `recoverInterrupted` now takes the held locks as a function and calls it after `outbox.list()`. The inline comment explains why that order is enough: the lock is always taken before the item exists. `useJournal.uploadPass` and the harness both pass `() => heldLiveIds()`.
  - Test: a fake lock reader that, between the two reads, takes the lock and then creates the item. The new item stays `recording`, an old dead item in the same pass is still recovered, and a later pass reports the new one as `waiting`.
  - A second test pins the old failure: a lock snapshot taken before the recording started would have removed the item.
- **Fix 3: done.** Two parts:
  - **`holdLiveLock`** is now bounded by `LOCK_WAIT_MS` (1500 ms). If the request has not been granted in time, or it throws, or it rejects, the call rejects with `LiveLockUnavailable`. A grant that arrives after the bound gets an already-settled promise back, so the browser frees the lock at once.
  - **`recordingSession.start()`** catches that rejection and abandons the start cleanly: tracks stopped, no recorder, no item. The sheet shows the failure sentence `LOCK_FAILED_MESSAGE`.
  - I chose abandon over "record without the lock". Where Web Locks exist, other tabs treat an unlocked item as dead and would recover it from under the live recording. Browsers without Web Locks still record on the time rule.
  - Tests:
    - **Lock never granted:** the mic is still on at 999 ms and released at 1000 ms. No item, the failure sentence, and the late grant releases.
    - **Lock request throws:** `start()` resolves with no unhandled rejection, and the mic is released.
    - Two lock-level tests in `journalOutbox.test.ts`.
- **Fix 4: done.** A completion triggered by the `FINAL_CHUNK_WAIT_MS` timeout is now marked cut short, even after a plain Stop. Its `durationSec` is what was stored, and the sheet's event is `{type:'saved', cutShort:true}`. The reducer accepts `cutShort` on `saved`.
  - Tests: the never-stops case now asserts cut short, a duration of 5 s and that event. A twin test shows that when the recorder's own `stop` delivers the tail, a plain Stop stays whole.

## Verification
- `npx eslint .`: exit 0.
- `npx tsc -b`: exit 0.
- `npx vitest run`: **42 files, 602 passed** (593 in round 2).
- `npx vite build`: the main `index-*.js` is **196.89 kB gzip** (680.51 raw). Baseline is **198.09**, so it is **1.20 kB under**. `journalService` is now 0.99 kB gzip, with the `api` import.
- dist grep for the dev and harness markers: **0 files**.
- `journal-recorder` and `journal-guest` on port 5197 with `--retries=0`: **18 passed, 0 failed**.

## Files this round
- `src/storage/journalOutbox.ts`: `serverUserId` dep, recovery read order, bounded lock and `LiveLockUnavailable`.
- `src/services/journalService.ts`: `serverUserId`.
- `src/hooks/useJournal.ts`
- `src/storage/sessionUser.ts`: comment only.
- `src/hooks/recordingSession.ts`: lock failure handling, cut short on missing tail.
- `src/domain/journalRecorder.ts`: `saved.cutShort`.
- `src/components/journal/RecorderHarness.tsx`: recovery call.
- Tests: `src/storage/journalOutbox.test.ts`, `src/hooks/recordingSession.test.ts`.

## Known gaps
- When the account check stops a pass after the POST, the uploaded file stays on the server with no entry. The client has no way to delete it; the backend's cleanup of unreferenced files would have to cover it.
- When the tail is missing, the sheet's line "cut short at m:ss" uses the time the user stopped. The stored `durationSec` is the shorter, accurate figure.
