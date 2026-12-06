Mode B check, voice journal client. I changed nothing. I did not run Playwright, start servers or call Convex.

**A. Results.** `npx eslint .` printed no problems. `npx tsc -b` printed no errors. `npx vitest run` passed: 41 files, 563 tests. The worktree is `.claude/worktrees/agent-ab2b0571f95bb16d9`.

**Findings, most serious first**

1. **A recording can start after the sheet is closed, with no UI to stop it.** `src/hooks/useVoiceRecorder.ts:126` makes `end()` a no-op while `activeRef` is false. `activeRef` only turns true at line 194, after `getUserMedia` (line 159) and `outbox.start` (line 172) have resolved.
   - Sequence: tap Start, and while the permission prompt is open press Cancel or Escape (`RecordSheet.tsx:118`). Then grant the prompt.
   - `start()` carries on after unmount. It records, keeps the microphone on and uploads at the 10:00 cap, with nothing on screen.
   - This is a privacy problem: the mic runs invisibly and the tab is left holding a live stream.

2. **Account A's recording can be saved to account B.** `src/hooks/useJournal.ts:77-103`:
   - The single-flight `runJournalUpload(userId)` runs `uploadPass(userId)` for the first caller's user. A trigger that arrives mid-pass only sets `again`, and the repeat pass reuses the old `userId`.
   - `uploadOutbox` (`src/storage/journalOutbox.ts:409-448`) never re-checks who is signed in before each item.
   - The server does not check who uploaded a file (`convex/journal.ts:244-290`).
   - Sequence: A's pass is slow, or stuck on an offline item. A signs out and B signs in. B's trigger sets `again`. The loop re-runs for A while the Convex session is B. `createVoiceEntry` then files A's audio in B's journal and the device copy is removed.
   - The window is narrow, but the result is a private recording under the wrong account.

3. **A failed chunk write is dropped silently, and the sheet still says "Saved".** `useVoiceRecorder.ts:199` swallows every append error (quota, private mode).
   - Sequence: storage fills and every `appendChunk` aborts. `markComplete` still succeeds, so the item is `complete` with `chunkCount` 0 and the UI shows "Saved".
   - The uploader then sees `blob.size === 0` and removes the item without a word (`journalOutbox.ts:412-415`).
   - A partial failure leaves a gap in the audio, because the next chunk takes `seq = chunkCount` (line 255). Nothing checks `chunkCount` or `sizeBytes` before reporting "Saved".

4. **Recovery in another tab can complete or delete a live recording.** `journalOutbox.ts:340-355`. `liveHere` is per tab, and the other tab relies only on `updatedAt` being under 15 s old.
   - Sequence: tab A records. Laptop sleep or a frozen tab means no append for more than 15 s. Tab B loads and runs `recoverInterrupted`. With chunks it marks the item complete and it uploads partial. With no chunk yet it removes the item.
   - When A wakes, `appendChunk` and `markComplete` do nothing because the item is gone or already complete (lines 253, 234). A still shows "Saved" and the tail is lost.

5. **Possible tail loss on a track-ended stop.** `useVoiceRecorder.ts:138`: when `recorder.state` is already `inactive`, `end()` dispatches a synthetic `stop`. That runs `onstop`, which queues `markComplete`, before the browser's real final `dataavailable` fires. The last chunk is then appended after the item is complete. If the uploader reads the blob in between, the tail is uploaded missing and the item is removed.
   - This is timing-dependent. The normal Stop path is ordered correctly: `stop()` fires `dataavailable`, then `stop`, and both go through one queue.

6. **A bad item blocks the uploader.** `journalOutbox.ts:443-444`. Any failure that is not `journalPermanent` ends the pass. A POST that keeps returning non-2xx, or a `journal` refusal such as "too many held", leaves later items waiting on every trigger.
   - `src/hooks/useJournal.ts:91-110` also swallows pass-level exceptions with no message to the user.

7. **Interrupted recordings are picked up late.** The first pass skips an item under 15 s old, and no later trigger exists. Reload Today mid-recording and the item stays `recording` and hidden (`JournalPage.tsx:355`) until the next `online`, `visibilitychange` or save event.
   - If `outbox.get` fails after `markComplete` fails (`useVoiceRecorder.ts:227`), `markLive(id, false)` is never called. This tab then never recovers that item.

8. **Smaller points.**
   - `requestWakeLock` (lines 110-121) can resolve after `releaseDevices`, so the wake lock leaks until the page is hidden.
   - `start()` is not guarded against a double tap before the re-render, so a second stream can leak.
   - `deviceOutbox()` falls back to a memory outbox when `indexedDB` is absent (`journalOutbox.ts:319`). That is a recording that never survives the tab, with no warning.
   - `OutboxRow.tsx:530` has `void outbox.remove(...).finally(...)`, so a rejection is unhandled.
   - `postToUploadUrl` passes a raw JSON parse error through as the shown message.

**B, traces with no finding**
- **Removal (1).** `remove` is called in only four places. Two are after `createVoiceEntry` resolved with an entry. One is the `size === 0` case (finding 3). One is the user's confirmed Remove on a refused item. The empty-item cleanups at `useVoiceRecorder.ts:184` and `:246` and the recovery removal are all zero-chunk cases. A thrown `createVoiceEntry` after a good POST keeps the item and re-sends the same `clientId`. The server dedupes and deletes the duplicate file.
- **Ordering (3).** Appends go through one promise queue, so they are ordered. Each transaction is awaited.
- **POST (7).** `Content-Type` is the stored `mimeType`, `res.ok` is checked and `storageId` is validated as a string.
- **Backend match (9).** No mismatch. Function names, argument types, the result union, the codes (`journal`, `journalPermanent`) and the `EntryView` fields all match `convex/journal.ts`.
- **Gating (10).** Only `access` runs for a guest or a disallowed account. Every other call sits behind `allowed`. `deepblock_dev_journal` and `/dev/recorder` are both under `import.meta.env.DEV`, so they are compiled out of production.
- **Rendering (11).** There is no `dangerouslySetInnerHTML`, no `console.*` and no entry text in an attribute or URL. Entry text renders as React text.

**C. Tests**
- **Outbox rules.** They are real assertions on the in-memory outbox in `src/storage/journalOutbox.test.ts`:
  - rule 1: line 74
  - rule 2: lines 102, 113, 122, 139
  - rule 3: lines 150, 186, 203, 224, 241, 262
  - Amendment 1: lines 373, 392
- **Recorder transitions.** They are covered in `src/domain/journalRecorder.test.ts`, at reducer level only.
- **Not tested at all:**
  - the IndexedDB implementation
  - `useVoiceRecorder`, including the final chunk arriving after stop is requested, a failed append, and close during `requesting`
  - the account-switch or stale-user uploader case
  - cross-tab recovery beyond the 15 s clock test
- **"POST succeeded, createVoiceEntry failed, same clientId."** Test line 224 only throws from `createVoiceEntry`. It asserts the item is kept and later removed. It does not assert the `clientId` on the retry or that the POST is repeated. Partial.
- **"Final chunk after stop."** No test.

**D. Copy and privacy**
- No exclamation marks and no Title Case.
- The privacy page section 4 matches the feature record: it says "Not encrypted at rest" and names Cloudflare.
- `JournalPage.tsx:413` says "readable only by you", which sits awkwardly beside that "not encrypted" line. Minor.
- `RecordSheet.tsx:168` says "Saved. Transcribing…" before any upload. That is untrue if the entry is then held or the upload fails. Minor.
- `RecordSheet.tsx:108-111` says recording is "off until tomorrow" and disables Start at zero minutes left. That agrees with AC18's "will not start at zero".

**E. Files changed**
- New: `src/components/journal/`, `journal*` under `domain`, `hooks`, `services` and `storage`, `src/pages/JournalPage.tsx`, and `e2e/journal-*.spec.ts`.
- Modified: `App.tsx` (lazy route plus dev harness), `AppSidebar.tsx`, `navActive.ts` and its test, `PrivacyPage.tsx`.
- `src/pages/PlannerPage.tsx` gained one import, one `useJournalAccess()` call and one hidden-unless-allowed "Journal" menu item. The contract's "account menu item list" covers it and it is minimal.
- `DayPlanner.tsx` has only one import and one `<JournalMicButton/>` mount inside an `ErrorBoundary`. The spacer lives inside the mic component. This is as allowed.
- Nothing outside spec 02's column.
