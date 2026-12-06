# Spec 02: journal client

*Run:* `docs/00-orchestration/runs/2026-12-05-voice-journal/` · *Builder:* builder ·
*Worktree:* yes · *Time box:* 150 minutes of agent work

## Goal

A signed-in, listed user can tap a microphone button on Today, pick a journaling mode, record
up to ten minutes, stop, and trust that the recording is safe on the device until the server
has it. `/journal` lists their entries by day and lets them edit, delete, retry, type an entry
and export everything as Markdown. A guest or an unlisted account sees none of it. The backend
is being built in parallel by spec 01; you build against `02_CONTRACT.md`.

## Inputs (read all of these first)

- `02_COMMON.md` in the run folder: setup, commands, hard rules, project traps. Do its first
  steps first.
- `02_CONTRACT.md`: function names, shapes, constants, refusal codes, and how your service file
  references the functions until integration. Binding.
- The feature record (path in `02_COMMON.md`): sections 1, 2 (modes table, Flow, Failure), 2a
  and "Step 0 results" (WebM first, MP4 only where WebM is not offered).
- `CLAUDE.md` in your worktree: "Responsive foundations", "Sheets", "Routing", "Data safety".
- The three design skills, in this order: `apple-design`
  (`~/.claude/skills/apple-design/SKILL.md`; cite `file.md › Heading` for each decision it
  drives), `frontend-design` (`~/.claude/skills/frontend-design/SKILL.md`; plan tokens, type and
  layout first, and its writing rules govern all copy), then `web-design-guidelines`
  (`~/.claude/skills/web-design-guidelines/SKILL.md`) over your changed files before you report.
- Code to read for the house patterns: `src/components/ui/Sheet.tsx` (`Sheet`, `ActionSheet`),
  `ui/TextButton.tsx`, `ui/Notices.tsx`, `src/components/challenge/ChallengeChrome.tsx` (how a
  route shows the sign-in form to a guest), `src/pages/ReviewPage.tsx` (a route that renders its
  own `MobileTabBar`), `src/services/challengeService.ts` (service wrappers and
  `challengeErrorMessage`), `src/hooks/useChallenges.ts`, `src/storage/activeBlock.ts` (a
  device-side record that outlives the tab), `src/domain/navActive.ts`,
  `src/components/layout/AppSidebar.tsx`, `src/components/planner/DayPlanner.tsx` around the
  `ChallengeTodayBlock` mount and the tab-bar spacer.
- `~/.claude/skills/secure/SKILL.md` and `references/seven-doors.md`, `checklist.md`. Check ids
  you must cover: D1 to D7; AC1, AC8, AC9, AC10, AC15; IN9 to IN12; WB5; PR1 to PR3, PR5; LG4 to
  LG6; SE7.
- ECC reference skills, as advice only: `ecc:react-patterns`, `ecc:tdd-workflow`,
  `ecc:e2e-testing`.

## Deliverables (exact paths)

Pure logic, each with a `.test.ts` beside it:
- `src/domain/journalModes.ts`: the five modes with id, label, a one-line "when to use it", and
  prompts, exactly as the record's table. `capture` is first and the default.
- `src/domain/journalRecorder.ts`: the recorder as a pure state machine (state, event → state):
  `idle → requesting → recording → saved`, plus `denied`, `unsupported`, `error`; the 10:00 cap;
  the last-minute countdown flag; `cutShort`. No browser APIs in this file. Also
  `pickMimeType(isTypeSupported)`: `audio/webm;codecs=opus`, then `audio/webm`, then `audio/mp4`.
- `src/domain/journalDays.ts`: group entries by local day, newest first; labels ("Today",
  "Yesterday", then a date); format a duration ("2 min 05 s") and a time of day.
- `src/domain/journalExport.ts`: entries → one Markdown string (format below).

Storage:
- `src/storage/journalOutbox.ts`: an `Outbox` interface with two implementations, IndexedDB (the
  real one, database `deepblock_journal_outbox_v1`) and in-memory (for tests; no new
  dependency). An item: `clientId`, `userId`, `mode`, `date`, `recordedAt`, `mimeType`,
  `chunks` (appended one at a time), `durationSec`, `state`
  (`recording | complete | refused`), `cutShort`, `lastError?`. Operations: start an item,
  append a chunk (also updates `durationSec`), mark complete, mark refused, list for a user,
  read one as a `Blob`, remove.

Wiring:
- `src/services/journalService.ts`: every function reference (see the contract), thin wrappers,
  `journalErrorMessage(err)` and `journalErrorCode(err)`.
- `src/hooks/useJournal.ts`: `useJournalAccess()` (skipped for guests), the paginated list, the
  outbox list for the current user, and the uploader.
- `src/hooks/useVoiceRecorder.ts`: `getUserMedia`, `MediaRecorder` (32 kbps asked, 5-second
  timeslice), level from an `AnalyserNode`, wake lock (re-requested on `visibilitychange`), the
  machine above, chunks written to the outbox as they arrive.

Interface:
- `src/components/journal/JournalMicButton.tsx`, `RecordSheet.tsx`, `JournalEntryCard.tsx`,
  `JournalComposer.tsx` (typing an entry), `OutboxRow.tsx`, and whatever small pieces you need.
- `src/pages/JournalPage.tsx`, lazy-loaded from `src/App.tsx` at `/journal`.
- `src/components/planner/DayPlanner.tsx`: mount the mic button, nothing else.
- A "Journal" item in the sidebar and in the account menu, shown only when
  `access.allowed`; `navActive` lights it on `/journal`.
- `src/pages/PrivacyPage.tsx`: a numbered section for the journal (text below) and the "Last
  updated" line set to December 2026.
- `e2e/journal-guest.spec.ts`.
- A dev-only harness route `/dev/recorder`, registered only when `import.meta.env.DEV`, that
  mounts `RecordSheet` with the in-memory outbox and no server, so Playwright can drive the
  recorder with Chromium's fake microphone as a guest. `e2e/journal-recorder.spec.ts` uses it.

## Behaviour to build

**Never lost (the rule under everything).** Read `docs/data-safety.md` first; a recording is
treated like worked minutes.
1. Start creates the outbox item before the recorder starts. Each chunk is appended as it
   arrives. Stop, the 10:00 cap, the audio track ending, or a recorder error all mark the item
   `complete` (with `cutShort` true for anything but Stop and the cap).
2. On load, an item of the current user still in state `recording` (the tab was killed) is
   marked `complete` with `cutShort` true if it has at least one chunk, and removed if it has
   none.
3. The uploader handles `complete` items of the **current** user only, one at a time, oldest
   first: `generateUploadUrl` → `POST` the `Blob` with its `Content-Type` → `createVoiceEntry` →
   remove the item. It runs after Stop, on load, on `online`, and when the page becomes visible.
   Any failure leaves the item in place with `lastError`. `journalPermanent` marks it `refused`
   and the uploader never sends it again. A `journal` refusal (not listed, too many waiting)
   leaves it `complete` and shows the server's sentence.
4. Signing out does not delete the outbox. Items of another user id are neither shown nor
   uploaded.
5. Closing the sheet while recording (Escape, scrim, drag, the route changing) stops and saves.
   There is no discard while recording; an unwanted entry is deleted afterwards from the journal.
6. A `refused` item shows "Couldn't be saved" with the reason and two actions, "Save audio
   file" (downloads the blob) and "Remove" (through an `ActionSheet`).

**Recorder sheet.**
7. Opens on "Quick capture". The five modes are one choice group (`role="radiogroup"` or the
   house equivalent); choosing one shows its prompts as a short list above Start. While
   recording, the prompts stay visible and the mode cannot change.
8. Before Start it shows the time left today from `access.secondsLeftToday` ("28 min left
   today"); at zero Start is disabled and the sheet says the recording would be transcribed
   tomorrow and offers "Write instead".
9. Recording: a timer (`role="timer"`, not announced every second), a level meter
   (`aria-hidden`), one Stop button. Through the last minute the timer shows the time remaining
   and says so once through a polite live region.
10. After Stop: one line, "Saved. Transcribing…" or "Saved. Waiting to upload." (offline), with
    "Open journal" and "Done". If it was cut short, the line says so.
11. Microphone refused: a sentence saying it was blocked and where to allow it (browser or
    iPhone Settings, without guessing the exact menu path), and "Write instead". No
    `MediaRecorder` at all: "This browser can't record audio" and "Write instead".

**Mic button on Today.**
12. Rendered only when `access.allowed`. A fixed round button, at least 56px, labelled "Record a
    journal entry", bottom-right, clear of the tab bar and the home indicator on a phone
    (`.pb-safe-nav` logic) and of the right edge's safe area in landscape. It must never cover
    the last task row's controls: the page's bottom spacer grows by the button's height when it
    is shown. It sits below sheets and the toast dock in z-order and must not overlap the undo
    toast. Whether it uses the accent is a design decision to justify from the design skills and
    `docs/design/README.md` rule 4 ("one accent means act now").

**Journal page.**
13. Guest: the sign-in form, as the challenge routes show it. Signed in, not listed: one calm
    sentence, "The journal isn't open for this account yet", and nothing else.
14. Listed: outbox rows first, then entries grouped by day. Each entry shows time, mode label,
    length for voice entries, and its text. `transcribing` shows "Transcribing…" and fills in
    from the subscription; older than ten minutes it offers "Try again". `failed` shows
    "Couldn't transcribe" and "Try again". `held` shows "Will be transcribed tomorrow"
    (`allowance`) or "Too long to transcribe automatically" (`tooLarge`), each with "Try again".
15. Edit turns the text into a textarea with Save and Cancel; Delete goes through an
    `ActionSheet` that says it cannot be undone. Errors are `ErrorLine`s with the server's
    sentence.
16. "Write an entry" opens the composer (mode choice, textarea, Save); it calls
    `createTypedEntry` with a fresh `clientId`.
17. "Load more" pages the list. "Export" pages through every entry, then downloads
    `deepblock-journal-YYYY-MM-DD.md`.
18. An empty journal is an invitation with the record button, not a blank page.
19. Entry text is rendered as text. Never `dangerouslySetInnerHTML`. Line breaks are kept with
    CSS (`white-space: pre-wrap`).

**Export format** (one block per entry, oldest first, blocks separated by a blank line):

```
---
date: 2026-12-05
time: 14:32
month: December
day_of_week: Saturday
year: 2026
mode: When I slipped
source: voice
---

# Journal Entry

## Thoughts and Reflections

<the entry text>

## Tags

#journal #slipped
```

Entries that are not `ready` are exported with their status in place of the text ("(not yet
transcribed)").

**Privacy page text** (your wording may improve it; every fact must stay): the journal is off
unless switched on for an account; a voice entry's audio is uploaded, sent to Cloudflare Workers
AI to be turned into text, and deleted from Deepblock's storage once the text is saved;
Cloudflare states that it does not retain inputs or outputs after processing and does not use
them to train models (their statement, linked:
`https://developers.cloudflare.com/workers-ai/platform/data-usage/`); entries are readable only
through the account that made them and are never shown to a challenge partner or an admin
screen; they are not encrypted at rest, so the operator of the database could technically read
stored rows; an entry can be deleted at any time and deletion is permanent; a recording waits
on the device until it is uploaded.

## Acceptance criteria (each one checkable by a scout)

1. `npm run lint`, `npm test`, `npx tsc -b`, `npx vite build` are clean; the existing e2e
   suite passes on your private port with `--retries=0` (report the counts), plus your two new
   spec files.
2. Unit tests cover: every recorder transition including the cap at 600 s, the countdown flag
   from 540 s, denied, unsupported, and cut short; `pickMimeType` for a WebM browser, a Safari
   that offers only MP4, and one that offers neither; the modes table (five, `capture` first,
   prompts verbatim from the record); day grouping across midnight and labels; the export
   format byte for byte against a fixture; the outbox rules 1 to 4 and 6 above on the in-memory
   implementation, including "a failed upload leaves the item", "removed only after
   `createVoiceEntry` resolves", "`journalPermanent` becomes `refused` and is never re-sent",
   "another user's items are not listed or uploaded", and "a killed recording with chunks
   becomes complete and cut short".
3. `e2e/journal-guest.spec.ts`: a guest on `/` sees no "Record a journal entry" button; a guest
   on `/journal` sees the sign-in form and no entry list; at 390x844 with touch and at 1280x900.
4. `e2e/journal-recorder.spec.ts` on `/dev/recorder` with Chromium's fake microphone
   (`--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`): Start shows a running
   timer; Stop shows the saved line; the in-memory outbox holds one `complete` item with at
   least one chunk and a `mimeType` starting `audio/webm`; Escape while recording stops and
   saves rather than discarding; with microphone permission denied the sheet shows the blocked
   sentence and "Write instead"; the sheet traps focus and every control is at least 44px on a
   coarse pointer.
5. `npx vite build` output (`dist/`) contains neither the string `/dev/recorder` nor the
   harness component's marker text; the main entry chunk grew by no more than 2 kB gzip
   against the same build of `origin/main` (report both numbers; the journal page and the
   recorder sheet are in lazy chunks).
6. With `access.allowed` false, no journal function other than `access` is ever called (show
   where the gate is), and a guest calls none at all.
7. A grep of your changed files shows no `dangerouslySetInnerHTML`, no `console.log` of entry
   text, and no `role="status"` added on Today.
8. The mic button never overlaps the last task row's controls, the tab bar or the undo toast at
   390x844 and 280x653 with touch, and at 844x390 landscape; evidence is a viewport screenshot
   per size from a dev-only way of forcing `allowed` (the harness route may show the button over
   a tall placeholder; say what you did), with bounding boxes compared in a test where possible.
9. The `web-design-guidelines` pass over your changed files is in the report as `file:line`
   findings, each fixed or justified. The `apple-design` citations are in the report.
10. `PrivacyPage.tsx` states every fact listed above and nothing untrue.

## Constraints

- `02_COMMON.md` hard rules and project traps apply. Project rules from `CLAUDE.md` apply.
- No new dependency (no `fake-indexeddb`, no audio library, no IndexedDB wrapper).
- The planner's own state (`AppState`, `plannerDays`, `usePersistentState`) is not touched: the
  journal never writes to it. No habit tick.
- The phone tab bar is not changed (that is a later slice). No sixth tab.
- All colour, type and spacing come from the existing tokens and utilities. No new accent.
- Keep `DayPlanner.tsx` changes to the mount and the spacer.

## Out of scope

- Any file under `convex/`. Classification, titles, search, speaking pace. Live text while
  speaking. Playing audio back. On-device transcription.

## Verification the builder must run

- The commands in criterion 1, the bundle check in criterion 5, the greps in criterion 7.
- The `/secure` checks named under *Inputs*: for each id, pass with file and line or test name,
  a finding in the `F1 | severity | check | where | what an attacker can do | fix | state`
  format, or "not run" with the reason.

## Report to

Your final message, per `02_COMMON.md`. Say plainly what you could not verify without a real
iPhone or a signed-in session.
