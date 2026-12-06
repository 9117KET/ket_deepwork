# Round 2: spec 02, voice journal client

All nine fix items and all three of your decisions are done. Every check is green: eslint, `tsc -b`, the unit suite, the build, and all five requested e2e specs on the private port 5197 with `--retries=0`. The main chunk is now **196.86 kB gzip against the 198.09 baseline (−1.23 kB)**.

**Worktree:** `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\agent-ab2b0571f95bb16d9` (branch `worktree-agent-ab2b0571f95bb16d9`, HEAD still `6fedde7`). Nothing was committed, pushed or deployed, and there is no new dependency.

## Fixes
- **Fix 1: done.** The recorder logic moved out of the hook into `src/hooks/recordingSession.ts`, which has no React and can be tested over fake devices.
  - Until the recorder is live, `end()` cancels the start. Each await point in `start()` checks for that.
  - A cancelled start stops every track it got and starts no recorder. If it already created the outbox item, it removes it again. If it already took the lock, it frees it.
  - A second `start()` while one is pending is ignored. That is checked twice: the session's own phase, and `sessionRef.busy` in the hook.
  - A wake lock granted after the recording ended is released at once (`useVoiceRecorder.ts`, `requestWakeLock`).
- **Fix 2: done.** A new module `src/storage/sessionUser.ts` holds who is signed in, readable outside React.
  - `AuthProvider` writes it in a layout effect. `signOut` clears it before the token goes, and puts it back if sign-out fails.
  - `uploadOutbox` takes `deps.currentUserId()` and checks it before `generateUploadUrl`, before the POST and before `createVoiceEntry`. On a mismatch it stops with code `accountChanged` and leaves the item untouched.
  - `runJournalUpload` does nothing unless its caller is the signed-in user. Every pass, including a queued repeat, reads the user signed in when it starts.
- **Fix 3: done.** Chunks are written through one queue.
  - The first failed write sets `writeFailed`. Every later chunk, including the recorder's final one, is dropped, so the stored audio is one unbroken piece from the start. `seq` comes from `chunkCount` inside the write, so it never skips a number.
  - The recording then ends as `deviceFull`. The item is marked complete and cut short, with `durationSec` set to the last stored chunk.
  - The sheet says "This device ran out of room, so the recording stopped. The first m:ss was kept on this device."
  - When no chunk was stored at all, the item is removed and the sheet shows a failure sentence, not "Saved".
  - `deviceOutbox()` now returns null when there is no `indexedDB`. The sheet then says "This browser can’t keep a recording on this device, so recording is off here." and offers "Write instead". It never asks for the microphone.
- **Fix 4: done.** A Web Lock named `deepblock-journal-recording:<id>` (`holdLiveLock`) is taken before the item is created and freed only after it is complete.
  - `recoverInterrupted` takes `held` from `heldLiveIds()`, which reads `navigator.locks.query()`. A held item is never touched, however old its last write. An item nobody holds is recovered at once.
  - The 15-second rule is now only the fallback for browsers without Web Locks.
  - At stop, the recording tab reads its item back. If it is gone, or another tab already completed it, the sheet says so instead of "Saved".
- **Fix 5: done.** Every ending now waits for the recorder's own `stop` event, which comes after its final chunk. The synthetic `stop` event is gone.
  - The wait is bounded by `FINAL_CHUNK_WAIT_MS` (2000 ms) for a browser that never sends `stop`.
  - A recorder that stops on its own goes through the same path.
  - Nothing is written after completion. The uploader reads only `complete` items, so audio still waiting to complete is never read.
- **Fix 6: done.** `recoverInterrupted` now returns `waiting`. When anything is waiting, `runJournalUpload` runs again after `STALE_RECORDING_MS + 1 s` for whoever is signed in then.
  - `markLive(id, false)` and the lock release sit in the `finally` of completion, and in every path that abandons a start.
- **Fix 7: done.** A failure that belongs to one item records `lastError`, adds the item to `result.failed`, and the pass moves on. That covers an HTTP error on the POST and a thrown validation refusal.
  - The pass ends only on failures that would hit every item:
    - `journalErrorEndsPass`: offline, a network or TypeError, "Not authenticated".
    - `messageEndsPass`: "isn’t open for this account", "Too many recordings are waiting".
    - a returned `journal` refusal.
  - `OutboxRow` now catches a failed `remove` and shows a sentence.
  - `postToUploadUrl` turns a body that is not JSON into "The upload did not return a file id. It will be tried again."
- **Fix 8: done.** The sheet now says "Saved on this device. Sending…", or "Saved on this device. It will be sent when you’re back online." when offline. Cut-short and device-full versions follow the same pattern.
  - JournalPage's empty state now reads "private to your account. Entries are protected by access rules, not encrypted at rest", with a link to the privacy page. That matches section 4.
- **Fix 9: done.** Each requested test, with where it lives:
  - **Account switch mid-pass:**
    - `journalOutbox.test.ts`: "A signs out and B signs in mid-pass…". It asserts no POST and no `createVoiceEntry`, and that A's item deep-equals its state before the pass.
    - Two more cases: the account changes after the POST, and a pass runs for an account that is not signed in.
  - **Failing `appendChunk`:** `recordingSession.test.ts`, "rule 3". The recording ends, the item is complete and cut short with 1 chunk and 5 s, the event is `saved {deviceFull, keptSec: 5}`, and the read-back is the first chunk only. A second case covers the very first write failing: no "Saved", and no item left.
  - **Completion after a late final chunk:** two "rule 4" tests. The late chunk arrives after an error; the call order is append, append, complete. And a `stop` that never comes: completion at exactly 2000 ms, and a chunk after that is not written.
  - **POST succeeded, `createVoiceEntry` threw:** the retry sends the same clientId, `['a','a']`.
  - **Recovery and a held-live item:** an item stalled for an hour but still held is left alone. An unheld item is recovered at once. A lock test covers taking and freeing.
  - **Close before grant:**
    - Three units: closed during the permission prompt, during the lock, and during item creation.
    - A double-tap unit.
    - An e2e test that holds back the grant, closes the sheet, then grants. It asserts the track is `ended` and the outbox is empty.
  - **The IndexedDB outbox in Chromium:** `/dev/recorder?store=idb` uses its own database, `deepblock_journal_outbox_harness`. Two e2e tests:
    - record, stop, read back more than 0 bytes.
    - **reload mid-recording**: on load, recovery completes the item cut short at once, because the old tab's lock went with it.

## Decisions applied
- **PrivacyPage is lazy-loaded** in `App.tsx`: it is now its own chunk, `PrivacyPage-*.js` at 3.78 kB gzip.
- **The composer asks before discarding.** Closing it with typed text replaces the sheet with an ActionSheet, "Discard this entry" / "Discard entry". Cancel goes back with the text intact. It is one sheet at a time, not stacked.
- `calendar-sync.spec.ts` is untouched.

## Verification
- `npx eslint .`: exit 0.
- `npx tsc -b`: exit 0.
- `npx vitest run`: **42 files, 593 passed**, up from 563.
- `npx vite build`: main `index-*.js` is **196.86 kB gzip** (680.45 raw) against **198.09** at baseline. Grepping `dist/assets/*.js` for `/dev/recorder`, `Recorder harness`, `deepblock_dev_journal`, `outbox-dump` and the harness database name finds **0 files**.
- `journal-recorder` + `journal-guest`: **18 passed, 0 failed**.
- `mobile-today` + `mobile-responsive` + `touch-reorder`: **58 passed, 0 failed**.

## Files this round
**New:**
- `src/hooks/recordingSession.ts` and `src/hooks/recordingSession.test.ts`
- `src/storage/sessionUser.ts`

**Changed:**
- `src/hooks/useVoiceRecorder.ts`: rewritten as a thin wrapper over the session.
- Storage: `src/storage/journalOutbox.ts` and its test.
- Recorder domain: `src/domain/journalRecorder.ts` and its test (new `deviceFull` and `noStorage` events, the `saved` payload, `keptSec`).
- Service and hook: `src/services/journalService.ts` (`journalErrorEndsPass`), `src/hooks/useJournal.ts`.
- Components: `RecordSheet.tsx`, `RecorderHarness.tsx`, `OutboxRow.tsx`, `JournalComposer.tsx`.
- Pages and routes: `src/pages/JournalPage.tsx`, `src/App.tsx`.
- e2e: `e2e/journal-recorder.spec.ts`.
- **Outside the client column:** `src/contexts/AuthContext.tsx`, which publishes the session user. It is three small additions.

## Known gaps
- The re-run timer from fix 6 is not unit-tested; it lives in the module-level code in `useJournal.ts`. The recovery it triggers is tested, and so is the reload case with locks.
- If another tab removes an item mid-recording, IndexedDB's `appendChunk` returns silently with no error. That case is caught at stop, as the "gone" sentence, not at the next write.
- These still cannot be checked here: iPhone Safari, which records MP4 and has a different Web Locks and wake lock story, and the whole signed-in upload path against the real backend.
