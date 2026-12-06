# REPORT: spec 02, voice journal client

**Worktree:** `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\agent-ab2b0571f95bb16d9`, branch `worktree-agent-ab2b0571f95bb16d9`. HEAD is still `6fedde7`. Nothing was committed, pushed or deployed. No npm install was run and nothing called Cloudflare. I did not write a report file (the harness rule says return it here). Please file it under the spec's *Report to* path.

## Two things to look at first

1. **Criterion 5 is missed by 0.41 kB gzip.** The main chunk is `index-*.js` at **200.50 kB gzip** (692.90 kB raw). Baseline `6fedde7`, built the same way, is **198.09 kB gzip** (686.71 kB raw). That is **+2.41 kB** against a 2 kB budget.
   - With PrivacyPage swapped back to the baseline version, main is **199.59 kB (+1.50)**. So the privacy section the spec requires costs about 0.9 kB gzip; everything else fits the budget.
   - What else is in main: `journalGate.ts` (the access hook, which loads the service with a dynamic import), the lazy route wrappers, a small `JournalMicButton` wrapper, and the sidebar and menu items. Vite's modulepreload helper is also new, because the baseline had no dynamic import.
   - Everything else is in lazy chunks (kB gzip): RecordSheet 5.72, JournalPage 3.93, useJournal 3.87, JournalMicFloating 1.45, journalService 0.87, JournalRecordHost 0.28.
   - You choose: accept it, lazy-load PrivacyPage (outside my column), or shorten the privacy text.
2. **Amendment 1 is applied.**
   - `createVoiceEntry` is typed as `CreateVoiceResult`, defined in `src/services/journalService.ts:57-59`.
   - `returnedRefusal()` (`src/storage/journalOutbox.ts`) handles a returned refusal exactly like a thrown one with the same code:
     - `journalPermanent` marks the item refused, the pass goes on, and the item is never re-sent.
     - `journal` leaves the item `complete`, stores the sentence as `lastError`, and stops the pass.
   - The upload POST now sends the item's stored `mimeType` as its Content-Type, never the rebuilt blob's type. `postToUploadUrl(url, blob, contentType)` and `UploadDeps.postAudio` gained that argument.
   - New unit tests: a returned permanent refusal, a returned `journal` refusal, the plain result, and a stored type sent for a typeless blob.
   - "Past the allowance" needs nothing on the client: Start is disabled only when `secondsLeftToday === 0`.

## Done

All spec deliverables are built:

- **Domain modules, each with tests:** modes, recorder state machine, days, export, status line.
- **Storage:** the IndexedDB and in-memory outbox with recovery and uploader, with tests.
- **Service:** 8 `makeFunctionReference` refs in one `journalRefs` object.
- **Hooks:** access, entries, outbox items, single-flight uploader, voice recorder.
- **Components:** the record button (neutral, raised above toasts), RecordSheet, composer, entry card, outbox row, mode picker.
- **`/journal` page:** lazy-loaded, behind ChallengeChrome's sign-in form.
- **Today:** one DayPlanner mount.
- **Navigation:** a sidebar item and an account-menu item, shown only when access is allowed. `navActive` lights `journal`.
- **Privacy page:** a new section 4, "Voice journal", with "Last updated: December 2026".
- **`/dev/recorder` harness:** dev only.
- **Two e2e specs.**

## Files

All paths are relative to the worktree.

**New:**
- Domain: `src/domain/journalModes.ts`, `journalRecorder.ts`, `journalDays.ts`, `journalExport.ts`, `journalStatus.ts`, plus a `*.test.ts` for each.
- Storage: `src/storage/journalOutbox.ts` and `journalOutbox.test.ts`.
- Service: `src/services/journalService.ts`.
- Hooks: `src/hooks/journalGate.ts`, `useJournal.ts`, `useVoiceRecorder.ts`.
- Components in `src/components/journal/`: `JournalMicButton.tsx`, `JournalMicFloating.tsx`, `JournalRecordHost.tsx`, `RecordSheet.tsx`, `ModePicker.tsx`, `JournalComposer.tsx`, `JournalEntryCard.tsx`, `OutboxRow.tsx`, `RecorderHarness.tsx`.
- Page: `src/pages/JournalPage.tsx`.
- e2e: `e2e/journal-guest.spec.ts`, `e2e/journal-recorder.spec.ts`.

**Modified:** `src/App.tsx`, `src/components/planner/DayPlanner.tsx` (the mount only), `src/components/layout/AppSidebar.tsx`, `src/domain/navActive.ts`, `navActive.test.ts`, `src/pages/PrivacyPage.tsx`.

**Outside the contract's client column:**
- `src/pages/PlannerPage.tsx`: the account-menu "Journal" item lives there.
- `journalGate.ts`, `JournalMicFloating.tsx` and `JournalRecordHost.tsx` are extra files. They are splits made to keep the main chunk small.
- `journalStatus.ts` was moved out of the entry card to satisfy lint.

## Verification

- **Unit tests:** `npx vitest run` gives 41 files, **563 passed**.
- **Lint and types:** `npx eslint .` exits 0. `npx tsc -b --force` exits 0.
- **Build:** `npx vite build` builds in 3.46 s.
- **Criterion 5, dev code in the build:** grepping `dist/assets/*.js` for `/dev/recorder`, `Recorder harness`, `deepblock_dev_journal` and `outbox-dump` finds **0 files**. Main is 200.50 against 198.09 kB gzip (see above).
- **Full e2e** (scratch config `C:\Users\kinlo\AppData\Local\Temp\claude\s\060393207655\scratchpad\pw.config.ts`, port 5197, `reuseExistingServer:false`, `--retries=0`): **264 passed, 2 failed**.
  - `calendar-sync.spec.ts:154` fails because the test hardcodes port 5173 in its expected `redirect_uri`; on port 5197 it received `http://localhost:5197/calendar/callback`. That is the private port, not my code.
  - `work-safety.spec.ts:274` timed out at 24.6 s under full-suite load. Run alone it **passes** (6.0 s).
- **Criterion 3, guest e2e** (`journal-guest.spec.ts`, 4/4 pass, at 390x844 with touch and at 1280x900):
  - Today has no record button and no spacer, and no Journal link.
  - `/journal` shows `#email` and the "Your journal" heading, with no record, write or export buttons.
  - Every WebSocket frame and request was watched: a guest sent **no** `journal:` function. There were no page errors.
- **Criterion 4, recorder e2e** (`journal-recorder.spec.ts`, 10/10 pass, Chromium fake mic):
  - Modes: the five-radio group with arrow keys works, and the prompts show.
  - At zero minutes left, Start is disabled and "Write instead" is offered.
  - Start shows a running `role=timer`, and the outbox item exists while recording. Stop shows "Saved. Transcribing…" and the outbox holds one `complete` item with `chunkCount ≥ 1`, `audio/webm` and at least 2 s.
  - Escape while recording saves the item.
  - **The denied case is stubbed:** `getUserMedia` is made to reject with `NotAllowedError` through addInitScript, because headless Chromium cannot click Block. The sheet shows "Microphone blocked", the sentence and "Write instead", and the outbox stays empty.
  - With no MediaRecorder, the sheet says "This browser can't record audio."
  - On a phone, Tab and Shift+Tab stay inside the sheet, `#root` is inert, and `undersizedTouchTargets` is `[]` before, during and after recording.
- **Criterion 8, record button** (with `deepblock_dev_journal=1` and `seedRichDay`, all pass):
  - Checked at 390x844 and 280x653 with touch after `document.fonts.ready`, and at 844x390.
  - The button is at least 56 px and inside the viewport, and it sits above the tab bar.
  - Scrolled to the end, the last visible task row is fully on screen and none of its buttons overlap the mic.
  - After a delete, the undo toast and the mic do not overlap; the mic is raised above it.
  - Screenshots are in `C:\Users\kinlo\AppData\Local\Temp\claude\s\060393207655\scratchpad\shots\`: `mic-390x844.png`, `mic-390x844-undo.png`, `mic-280x653*.png`, `mic-844x390*.png`.
- **Criterion 7, greps** over the journal files and DayPlanner:
  - No `dangerouslySetInnerHTML`.
  - No `console.*` in any journal file. DayPlanner's two `console.warn` calls are in the baseline.
  - `role="status"` appears only at DayPlanner:846/854, which are in the baseline. My diff to DayPlanner is the import and the mount only.
- **Criterion 6, gating:**
  - `useJournalAccess` is skipped for guests and treats any error as not allowed. Its reading is keyed by userId, so switching accounts never shows the last account's state.
  - The mic, sidebar item and menu item render only when `allowed`.
  - The page shows "The journal isn't open for this account yet" when not allowed.
  - The dev override is compiled out of production (dist grep above).

## /secure (client side)

- **D1:** pass. The bundle holds no secret; only function names. Journal text and audio are never logged.
- **D2:** pass. No key was added. `.env` is untracked and was copied in.
- **D3, D4, D5, D7:** not run, because they are server-side (spec 01). The client passes no userId to the server; the caller comes from the session (`journalService.ts` header).
- **D6:** not applicable; there is no signup or credit flow.
- **AC1, AC8, AC10:** server-side, so not run here. The client treats any failed access query as closed (`journalGate.ts`).
- **AC9:** pass. Hiding the UI is cosmetic only; every call is checked by the server's own guard (per the contract).
- **AC15:** pass on the client. `JournalEntryView` lists exactly the contract's fields.
- **IN9:** pass. Entry text renders as React text with `whitespace-pre-wrap` (JournalEntryCard) and there is no raw HTML.
- **IN10:** pass. The only `href` values are `blob:` object URLs the code makes itself (OutboxRow.tsx:42-44, JournalPage.tsx:95-97), revoked after 10 s, plus the fixed Cloudflare link in PrivacyPage.
- **IN11:** pass. No eval and no string timers.
- **IN12:** not applicable; there is no rich HTML.
- **WB5:** not run. CSP is project-wide and unchanged by this diff.
- **LG4, LG5, LG6:** pass on the client. Nothing is logged at all. Server logging is spec 01's.
- **PR1:** pass. The privacy section 4 names what is stored, where (Convex, IndexedDB on the device) and who processes it (Cloudflare Workers AI).
- **PR2, PR3:** pass. There is no analytics.
- **PR5:** export is the owner's own entries only, through the paginated `list` query (`fetchAllEntries`, 100 per page). It is not logged on the client; the server would log it.
- **SE7:** pass. No secret is handled on the client. Error text is the server's ConvexError message only.
- **No Critical or High findings.**

## Design checks

**apple-design citations:**
- `privacy.md › Requesting permission`: the microphone is asked for only on "Start recording", never on load.
- `privacy.md › Best practices` (be transparent): the minutes-left line is shown before Start, and the privacy section explains the data.
- `sheets.md › Best practices` (one sheet at a time; an alternative to Done): "Write instead" and "Open journal" close the sheet before navigating, and Cancel sits beside Start.
- `feedback.md › Best practices` (show people when a command can't be carried out and why): denied, unsupported and refused states are sentences with a next step.
- `feedback.md › Best practices` (confirm a significant action): "Saved. Transcribing…" confirms the save.
- `accessibility.md › Mobility`: targets are 44 px or more, checked by e2e.

**web-design-guidelines findings** (Vercel command.md checklist):
- `JournalComposer.tsx:64-74`: closing the composer with typed text discards it without a warning ("warn before leaving with unsaved changes"). **Not fixed**; listed as a suggestion.
- The checklist's "Title Case for headings and buttons" is **justified as not applied**: the project rule is sentence case.
- `journalDays.ts` `formatTimeOfDay`/`dayLabel` use fixed English formats, not `Intl`. **Justified**: this matches the existing challenge screens.
- Everything else passes:
  - Textareas have labels, `name` and `autoComplete="off"` (JournalComposer.tsx:61-68, JournalEntryCard.tsx:100-106).
  - The icon-only mic has an aria-label, and the level meter is `aria-hidden`.
  - Focus uses `focus-visible` rings; there is no `transition-all`.
  - Times and durations use `tabular-nums`.
  - The loading line ends with an ellipsis.
  - Delete asks once, through an ActionSheet.

## Open questions

- The main-chunk overshoot (above): accept it, or lazy-load PrivacyPage?
- `calendar-sync.spec.ts:154` hardcodes port 5173 and will always fail on a private port. Should the test be left as it is?

## Known gaps and contract deviations

- The contract constants are a **local copy** in `journalRecorder.ts`. Replace them with the shared module at integration.
- The outbox item field is `chunkCount`, not the contract's `chunks`. The chunks themselves live in a separate store.
- A `saving` recorder state was added between recording and saved.
- Closing the sheet mid-recording saves the recording and does **not** mark it `cutShort`. Only `trackEnded` and `recorderError` count as cut short.
- `JournalEntryId` is a branded string until the generated `Id` exists. `journalRefs` becomes `api.journal` at integration.
- I chose the export tag names: `capture`, `slipped`, `work-review`, `good-things`, `weekly-review`.
- I could not test these:
  - real iPhone Safari: MediaRecorder `audio/mp4`, wake lock, background tab.
  - any signed-in flow: upload, transcribe, list, edit, delete, export.
  - the real permission prompt.
- A client shipped before its backend reads the journal as closed: the access query errors, which is read as not allowed. That is safe.
- The harness `<pre>` got `break-all`, because a long JSON line widened the page and the scrim covered Stop.

## Suggestions

- Add an unsaved-text guard (an ActionSheet) to the composer's Cancel.
- Make `calendar-sync.spec.ts` derive `EXPECTED_REDIRECT_URI` from `baseURL`.
- Lazy-load PrivacyPage. It is rarely visited, and doing so would bring main under the baseline.
