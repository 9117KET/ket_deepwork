# Voice journal, slice 1: tap, talk, stop, saved

Date: 2026-12-05 · Tier: Feature (two-sided: backend and client) · Branch: `feat/voice-journal`
(from `main` at `6fedde7`, worktree `.claude/worktrees/voice-journal`) · Status: build

This is slice 1 of three. Slice 2 (AI classification, titles, search, speaking pace) and slice 3
(tab consolidation) each get their own record.

## 1. Brief

- **Who and what problem:** the owner journals ("reports his life"), mostly after a failure or a
  mistake, and to practise saying a thought clearly. Ideas arrive while walking. His journal today
  is an Obsidian vault (`my_voice_journal_and_more`) dictated at the computer; it went from 20
  entries in January 2026 to 1 each in October and November.
- **What they do today:** sit down, open an editor, dictate through a desktop tool. Nothing works
  on the phone while walking.
- **What changes for them:** on the phone, one tap opens the recorder, a second starts it, a third
  stops it. The words are transcribed and saved to a private journal. A mode can be picked first,
  which shows two to four prompts to speak to. Typing an entry works too.
- **Business rule, in plain words:** a recording, once stopped, is never lost: it is kept on the
  device until the server has it, and the audio is kept on the server until the transcript is
  saved. An entry is readable only by the account that made it. Audio is deleted once it has
  been transcribed. The journal is switched on per account by the owner; for now only his.
- **Out of scope (later slices or never):** AI classification, titles, search, speaking-pace
  feedback (slice 2). Merging tabs (slice 3). Live text while speaking. On-device transcription.
  Keeping audio. Sharing an entry. Showing anything from the journal to a challenge partner or an
  admin. German (the transcriber detects language on its own, but only English is tested).
- **Who must not be able to do this:** a signed-out caller; a signed-in account that is not on the
  journal list; any account reading, changing or deleting another account's entry; an admin
  through the admin list.

### Acceptance criteria

Capture
- [ ] AC1: an allowed, signed-in user sees a microphone button on Today; tapping it opens the
  recorder sheet with "Quick capture" selected and a Start button.
- [ ] AC2: choosing a mode shows that mode's prompts; the five modes and their prompts are the
  ones in the table under *Design*.
- [ ] AC3: Start asks for the microphone once, then shows a running timer and a moving level;
  Stop ends it and the sheet says the entry is saved.
- [ ] AC4: a recording stops by itself at 10:00, with a visible countdown through the last minute.
- [ ] AC5: with the microphone refused, the sheet says so in a sentence, says how to allow it, and
  offers typing instead.
- [ ] AC6: with no connection at Stop, the entry shows "Waiting to upload" and uploads by itself
  when the connection returns; closing and reopening the app in between loses nothing.
- [ ] AC7: if recording is cut short (a call, the screen locking, the app going to the
  background), everything up to the cut is saved as an entry and the sheet says it was cut short.

Journal
- [ ] AC8: `/journal` lists the user's entries, newest first, grouped by local day, each with its
  time, mode and text; an entry still being transcribed says so and fills in without a refresh.
- [ ] AC9: a failed transcription shows "Couldn't transcribe" with Try again; the audio is still
  there to retry.
- [ ] AC10: an entry's text can be edited and saved; a typed entry can be added without the
  microphone.
- [ ] AC11: Delete asks once in an `ActionSheet`, then removes the entry and its audio for good.
- [ ] AC12: "Export" downloads every entry as one Markdown file in the vault's front-matter
  format.
- [ ] AC13: an entry still "transcribing" after 10 minutes offers Try again, and Try again
  transcribes it.
- [ ] AC14: once an entry is transcribed, its audio file no longer exists in storage.

Refusals
- [ ] AC15: a signed-out caller is refused by every journal function and nothing is written; the
  `/journal` route shows the sign-in form and no microphone button appears on Today.
- [ ] AC16: a signed-in account not on the journal list gets "The journal isn't open for this
  account yet" from every journal function, sees no microphone button, and no upload URL is issued.
- [ ] AC17: user B can never read, edit, retry, delete or export user A's entry, by list or by id.
- [ ] AC18: the recorder shows the minutes left today before Start and will not start at zero.
  A recording that still arrives past the 30-minute daily allowance is saved and held, "Will be
  transcribed tomorrow", with no transcription call made; typed entries still work.
- [ ] AC19: an uploaded file that is not audio is refused and deleted, and no entry is made. A
  real recording is never deleted for its size: one over the transcription size limit is saved
  and held, and one the server can never accept stays on the device with "Save audio file".
- [ ] AC20: nothing from the journal appears in `challengeDays`, `dayView`, `adminListChallenges`
  or the planner sync payload.

### Decisions the human made

| Question | Answer | Date |
|---|---|---|
| What "private" means | Private by access rules; the privacy page says so plainly | 2026-12-05 |
| Live text while speaking | First "both", then dropped from slice 1 after the research | 2026-12-05 |
| Keep audio? | Deleted once transcribed | 2026-12-05 |
| First slice | Capture first, AI second | 2026-12-05 |
| Transcription | Hosted, Cloudflare Workers AI, on its free allowance | 2026-12-05 |
| Phones | iPhone first; must also work on Android | 2026-12-05 |
| Language | English now; German possibly later | 2026-12-05 |
| Who gets it | The owner only, until he has tried it | 2026-12-05 |
| Journaling modes with prompts | Yes, the five proposed | 2026-12-05 |
| Daily allowance | 30 minutes of audio; past it the recording is kept and transcribed the next day | 2026-12-05 |
| iPhone check | On an early preview of the real feature, not a separate test page | 2026-12-05 |
| Tabs | Four-tab proposal accepted, done after the journal (slice 3) | 2026-12-05 |
| Everything else recommended in the grill | "Go with your recommendations": 10-minute cap, mic button on Today, real delete behind a confirm, entry dated to the local day, Markdown export | 2026-12-05 |

### Assumptions (not yet confirmed)

- A1. Workers AI accepts the iPhone's `audio/mp4` (AAC) recording. Its docs list no formats.
  **Build step 0 proves this with a real iPhone recording before anything else is built.** If it
  is refused, the fallback is decoding in the browser and uploading WAV at 16 kHz mono (10
  minutes is about 19 MB, so it would be sent in parts).
- A2. A 10-minute recording at 32 kbps is about 2.4 MB, 3.2 MB as base64, and the synchronous
  REST call takes that. No body limit is documented. Step 0 also sends a 10-minute file.
- A6. The transcription size limit is unknown until step 0 measures a real 10-minute iPhone file
  (2.4 MB if Safari honours 32 kbps, near 10 MB if it does not). The record gets the number then.
- A7. Ticking the "Journaling" habit on save is moved to slice 2. It writes planner state from
  outside the planner (a tick on a day not yet hydrated could overwrite newer remote tasks) and it
  changes the habit count a challenge partner sees; both need their own design.
- A4. The owner will create a Cloudflare account on the Free plan and an API token; I never see
  the token's value.
- A5. On the phone, slice 1 reaches `/journal` from the recorder sheet ("Open journal") and the
  account menu, and from the sidebar from `md` up. No sixth tab; the bar changes in slice 3.

## 2. Design

- **Stack and fit.** Convex table, public functions and one Node action, in the shape of
  `convex/challenges.ts`: caller from `getAuthUserId`, refusals as `ConvexError({ code, message })`.
  Convex file storage for the audio in transit. UI through `ui/Sheet`, `ActionSheet`, `TextButton`,
  `Notices`, `AppChrome`. The journal route is lazy-loaded so Today's bundle does not grow. **No
  new npm dependency.** One new outside service: Cloudflare Workers AI (model
  `@cf/openai/whisper-large-v3-turbo`), called with `fetch`.
- **Docs read (2026-12-05).**
  - Workers AI model schema: `audio` is a base64 string; output has `text`, `word_count`,
    `transcription_info.duration`. Model page: "Zero data retention: Yes".
  - Workers AI data usage: inputs and outputs are not retained after the request; "does not use
    Customer Content processed by Workers AI to train AI models".
  - Workers AI pricing: 10,000 neurons a day free; 46.63 neurons per audio minute (about 214
    minutes a day); on the Free plan, past the allowance "further operations will fail with an
    error". It does not bill.
  - Workers AI REST: `POST /client/v4/accounts/{id}/ai/run/{model}`, bearer token with "Workers AI
    - Read" and "Workers AI - Edit".
  - Convex 1.38 file storage: upload URL lasts 1 hour, the POST has a 2-minute timeout,
    `storage.get` returns a Blob in an action, `storage.delete` works from mutations and actions.
  - Convex limits: default runtime 64 MiB, Node runtime 512 MiB and 10 minutes. Hence a Node
    action for the base64 step.
  - WebKit: MediaRecorder on iOS records MP4 with AAC. Bug 204681 (open): the audio track ends
    when Safari is in the background for more than 30 seconds; capture is muted during a call.
  - Wake Lock: iOS Safari 16.4 and later; in home-screen apps reportedly from 18.4 (unverified).
  - Not found in any doc: accepted audio formats, a body size limit, whether Safari honours
    `audioBitsPerSecond`. Step 0 measures all three.
- **Data.** All additive; nothing existing changes.
  - `journalEntries`: `userId`, `clientId` (made on the device; makes a re-send a no-op), `date`
    (local ISO day), `recordedAt` (ms), `mode` (`capture | slipped | work | goodThings | weekly`),
    `source` (`voice | typed`), `status` (`transcribing | ready | failed | held`), `heldReason?`
    (`allowance | tooLarge`), `text`, `durationSec?`, `audioId?` (storage id, cleared when
    transcribed), `attempts`, `cutShort?`, `updatedAt`.
    Indexes `by_user_and_recordedAt`, `by_user_and_clientId`, `by_audioId`.
  - `journalUsage`: `userId`, `day` (UTC), `seconds`. Index `by_user_and_day`. The daily
    allowance. The device's claimed length (clamped to 1 to 600 s) is reserved when the entry is
    made and corrected to the length the transcriber reports, so a false claim cannot stretch it.
  - Rollback: revert the merge. The two tables stay defined (the project rule: a table definition
    is never removed before an export). Unsetting `JOURNAL_EMAILS` switches the feature off at
    once without a deploy.
- **The five modes** (`src/domain/journalModes.ts`, pure):

  | Mode | Prompts |
  |---|---|
  | Quick capture | none |
  | When I slipped | In plain facts, what happened? · What was in my control, and what was not? · One thing to do differently: "If …, then I will …" · One thing that went okay. |
  | Work review | What did I learn today? · What would I do differently? · What is tomorrow's first step? |
  | Three good things | Three things that went well today, and what I did to help each. |
  | Weekly review | What moved? · What stalled? · What will I stop or start? |

- **Flow.**
  1. Mic button → `RecordSheet` → Start: `getUserMedia`, `MediaRecorder` (`audio/mp4` on iPhone,
     `audio/webm;codecs=opus` elsewhere, picked by `isTypeSupported`; 32 kbps asked for), a wake
     lock held and re-requested when the page returns.
  2. Every 5 seconds the recorder hands over a chunk, appended to an outbox in IndexedDB keyed by
     the user id. A crash or a lock costs at most the last 5 seconds.
  3. Stop (or the 10:00 cap, or the track ending): the outbox entry is marked complete. The sheet
     says saved.
  4. The uploader (on Stop, on foreground, on `online`): `journal.generateUploadUrl` → POST the
     file → `journal.createVoiceEntry({ clientId, storageId, durationSec, mode, date,
     recordedAt })`. Only when that returns is the outbox entry removed.
  5. `createVoiceEntry` checks `clientId` (already there: return it), the file in `_storage`
     (audio type; a hard ceiling of 25 MB against abuse) and that no other entry holds the file.
     Inside the allowance and the size limit it inserts the entry as `transcribing`, reserves the
     seconds in `journalUsage`, and schedules `internal.journalTranscribe.run`. Outside either, it
     inserts the entry as `held` and schedules nothing: the recording is safe, just not yet text.
     A held entry is transcribed by "Try again" once the allowance allows.
  6. The Node action reads the blob, sends it to Workers AI, then `saveTranscript` stores the
     text, sets `ready`, clears `audioId`; the action deletes the file.
  7. `/journal` subscribes to `journal.list` (paginated, own entries), so the text appears by
     itself.
- **Failure.**
  - No network at Stop: stays in the outbox, shown as "Waiting to upload".
  - Upload or `createVoiceEntry` fails: outbox entry kept, retried later. A failed send never
    clears it (the rule that saved the planner in the 2026 outage).
  - Workers AI errors, times out or is past its daily allowance: up to 3 tries with a growing
    wait, then `failed`; the audio is kept and "Try again" re-queues it.
  - The action dies without reporting: an entry `transcribing` for over 10 minutes counts as
    stale, shows Try again, and `retryTranscription` accepts it.
  - A refusal that will never succeed (not audio, over the 25 MB ceiling) carries
    `code: "journalPermanent"`. The uploader stops retrying that item, keeps it on the device and
    offers "Save audio file". It is removed only by the user.
  - Empty transcript (silence): saved as `ready` with "Nothing was heard in this recording."
  - Signed out with entries in the outbox: they stay on the device and upload only after the same
    account signs in again; another account never receives them.
  - Storage: failed audio is kept until it is transcribed or its entry is deleted. An upload with
    no entry (the app died between the two calls) is retried from the outbox; a file that still
    ends up unreferenced is not swept in slice 1 (recorded as F-note under *Security*).
- **Risks and rollback.**
  - iPhone cuts a recording when the screen locks or the app is left (WebKit 204681). Mitigated,
    not solved: wake lock, 5-second chunks, "cut short" saved honestly. A web app cannot record
    in the background on iPhone.
  - A1 and A2 above; step 0 settles them before the build.
  - Two-sided deploy: backend first (`npx convex deploy`), then the client by merging to `main`.
    The backend is purely additive, so the old client is unaffected.
  - Way back: revert the merge on `main`; unset `JOURNAL_EMAILS` for an instant off. A rollback
    does not delete entries already saved.
- **ADRs written:** none. `docs/adr/` does not exist in this repo; the Cloudflare choice is
  recorded here and in `CLAUDE.md`.

## 2a. Security (`/secure`)

Tier: Feature · Checked on: 2026-12-05 (design only) · Diff: none yet · Status: designed

The project `CLAUDE.md` has no "Security" section, so this is a scoped init for the journal's
resources only. `docs/SECURITY_BASELINE.md` (2026-11-29) is the whole-repo audit; its open items
S4 to S18 are untouched here. S8 (sign-up email is not verified) matters to this design and is
dealt with under "Abuse cases".

### Flags raised

| Flag | Where in the plan | Check ids required |
|---|---|---|
| 1 New table | `journalEntries`, `journalUsage` in `convex/schema.ts` | D3, AC13, AC14, AC16, IN7, DB1 to DB12, DB17, DB18, DB19 |
| 2 New functions | `convex/journal.ts`, `journalInternal.ts`, `journalTranscribe.ts` | D4, D5, AC1, AC2, AC4, AC9, AC11, AC13, IN1, IN4, IN5, IN7, MO10, DB11, DB15, DB16, DB20, LG2, WB10 to WB12 |
| 3 New route | `/journal` | D1, D5, AC1, AC8, AC9, AC10, AC15, DB20 |
| 4 Read or change by record id | `updateText`, `remove`, `retryTranscription` take an entry id | D4, AC2 to AC6, AC12, AC13, IN7 |
| 7 Quota | 30 minutes of audio a day | D6, D7, AC14, MO5, MO7, MO16, MO17, MO18, MO22 |
| 9 Call to a model service | Workers AI from the Node action | D2, D6, SE5, MO10 to MO13, MO18 to MO23 |
| 10 New secrets and env vars | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`, `JOURNAL_EMAILS` | D2, SE1 to SE3, SE5 to SE8 |
| 12 File upload | audio to Convex storage | AC7, IN15 to IN18, DB13 |
| 13 Rendering user content | transcript text on `/journal` | IN9 to IN12, WB5 |
| 16 Personal data | journal text is the most sensitive data in the app | LG4 to LG6, PR1 to PR3, SE7 |
| 18 Deploy path | new env vars per environment, backend deploy | CD1 to CD29, WB1 to WB9, WB14 |
| 19 Export | Markdown export of all own entries | AC2, AC12, MO18 to MO20, PR5, LG4 |

Row 15 (model prompt) is not raised: slice 1 sends audio to a speech model and gives it no
instructions and no tools. Slice 2 raises it.

### Access control matrix rows added

| Role | Resource.action | After | Human's decision |
|---|---|---|---|
| Signed out | every `journal.*` function | deny | "you must log in" (2026-12-05) |
| Signed in, not on `JOURNAL_EMAILS` | every `journal.*` function | deny, with the sentence in AC16 | "better for me only" (2026-12-05) |
| Allowed user | create, list, edit, retry, delete, export | own only | "private to the people who are journaling" (2026-12-05) |
| Allowed user | another user's entry, by id or list | deny | same |
| Admin (`ADMIN_EMAILS`) | any journal data through admin functions | deny; no admin function reads the journal | "I cannot see it" (2026-12-05) |
| Challenge partner | any journal data | deny; never in a summary | same |
| Owner of the Convex project, in the dashboard | read rows | possible, and stated on `/privacy` | "Private by access rules" (2026-12-05) |
| Internal functions | `saveTranscript`, `markFailed`, `run` | internal only, not callable from a client | by design |

Matrix in the project `CLAUDE.md` updated: with the build (a new "Security" section, journal rows
only).

### Abuse cases and controls

| Flag | Abuse case | Control | Enforced where |
|---|---|---|---|
| 2, 3 | A signed-out caller calls `journal.list` or asks for an upload URL | `requireJournalUser` first in every public function: no user id → "Not authenticated" | `convex/journal.ts` |
| 2 | An account not on the list calls a function directly, skipping the hidden button | Same helper: the account's stored email must equal a `JOURNAL_EMAILS` entry exactly, the `isAdminEmail` rule; unset means nobody | `convex/_shared/journalAccess.ts` |
| 2 (S8) | Someone signs up as a look-alike of the owner's address | Sign-up holds a new account to one canonical address since #43, and the owner's address is already taken; comparison is exact | `convex/_shared/signUpProfile.ts`, `journalAccess.ts` |
| 4 | User A sends user B's entry id to edit, retry or delete | Load by id, then `entry.userId !== caller` → "Not one of your entries" (the same answer as a missing id) | `convex/journal.ts` |
| 4, 19 | A list or export returns others' rows | Every read goes through `by_user_and_recordedAt` with the caller's id; no function takes a `userId` argument | `convex/journal.ts` |
| 7, 9 | A script repeats voice entries to burn the allowance | Allowance read and reserved inside the same mutation that creates the entry; past it the entry is held and no action is scheduled. At most 20 held entries per account, then refused. Global cap: the Cloudflare Free plan fails, never bills | `createVoiceEntry`; Cloudflare plan |
| 7 | The device claims a 1-second length for a 10-minute file | The reservation is corrected to the transcriber's reported duration | `journalInternal.saveTranscript` |
| 9 | A retry loop calls the model without end | `attempts` capped at 3 per automatic run; "Try again" is a mutation that also checks ownership and the cap | `journalInternal.ts` |
| 10 | The Cloudflare token reaches the browser or the repo | Read from `process.env` only inside the Node action; never returned, never logged; listed by name in `.env.example` comments only | `convex/journalTranscribe.ts` |
| 12 | A huge or non-audio file is uploaded | `createVoiceEntry` reads `_storage`: type must start `audio/` and size ≤ 25 MB, else the file is deleted and the call refused. The upload URL is issued only to an allowed user | `convex/journal.ts` |
| 12 | A caller passes a storage id that belongs to another entry | Refused if any entry already holds that `audioId` (index `by_audioId`). The file is **not** deleted: it is the other entry's audio | `convex/journal.ts` |
| 19 | An export reads the whole table in one query | The export pages through `journal.list` on the client | `JournalPage` |
| 13 | A transcript contains markup | Rendered as React text, never as HTML; the export escapes nothing because it is a plain `.md` download | `JournalPage` |
| 16 | Journal text leaks into logs | No `console.log` of text, audio or the provider's response body; errors log the status code and entry id only | all three files |
| 16 | Journal text leaks to a partner, an admin or planner sync | It lives only in `journalEntries`; a test asserts the challenge and admin results and the sync payload carry none of it | tests under *Test plan* |

Never reaches the client: the Cloudflare token and account id; any other user's entry; storage ids
of other users; the provider's raw response.

Known limits, stated rather than solved in slice 1:
- F-note 1 (Low): a file uploaded but never attached to an entry is not swept. Only an allowed
  user can upload, and today that is one account.
- F-note 2 (Medium, accepted by design on 2026-12-05): the project owner can read rows in the
  Convex dashboard. This must be revisited, with encryption at rest, before the journal opens to
  other users.
- F-note 3: the audio passes through Cloudflare. Their page says zero retention and no training;
  that is their statement, not something this project can verify.

### Refusal tests

| Matrix cell | Caller | Expected | Test |
|---|---|---|---|
| every `journal.*` | signed out | "Not authenticated", nothing written | `convex/journal.test.ts` |
| every `journal.*` | signed in, not on the list; and with `JOURNAL_EMAILS` unset | the AC16 sentence, nothing written, no upload URL | `convex/journal.test.ts` |
| edit, retry, delete by id | user B with user A's real entry id | "Not one of your entries", entry unchanged | `convex/journal.test.ts` |
| list, export | user B, while A has entries | none of A's | `convex/journal.test.ts` |
| create voice entry | over 30 minutes that day | entry held, no action scheduled, `fetch` never called; the 21st held entry refused | `convex/journal.test.ts` |
| create voice entry | non-audio file; file over 25 MB | refused, file deleted | `convex/journal.test.ts` |
| create voice entry | storage id already held by another entry | refused, and the file still exists | `convex/journal.test.ts` |
| create voice entry | claimed length 1 s, reported length 600 s | usage ends at 600 s | `convex/journal.test.ts` |
| internal functions | called through the public `api` | not reachable (they are not on `api`) | type-level, plus a test that `api.journalInternal` is undefined |
| `/journal`, mic button | guest in a browser | sign-in form; no button | `e2e/journal-guest.spec.ts` |
| webhook | n/a | no webhook in this change | n/a |

Design approved by the human on: 2026-12-05 ("yes to all three, go ahead and build": the design with its security block, the 30-minute daily allowance, and the iPhone check on an early preview instead of a separate test page)

## 3. Test plan

| # | Criterion or piece | Unit | Integration (`convex-test`) | End-to-end | Performance | Access |
|---|---|---|---|---|---|---|
| AC1, AC15, AC16 | Button and route gating | `journalAccess` rule | `journal.access` per caller | guest: no button, sign-in on `/journal` | n/a | signed out, not on list |
| AC2 | Modes and prompts | `journalModes.test.ts` | n/a | by hand | n/a | n/a |
| AC3, AC4, AC7 | Recorder state machine (idle → recording → stopped, cap, cut short) | `recorderMachine.test.ts`, pure, fake clock | n/a | Chromium with a fake microphone on a guest-safe harness route in dev builds only; real iPhone by hand | Start to recording under 1 s on the iPhone, by hand | n/a |
| AC5 | Microphone refused | machine test | n/a | Chromium with permission denied | n/a | n/a |
| AC6 | Outbox: kept on failure, removed only on success, keyed by user | `journalOutbox.test.ts` with `fake-indexeddb` only if it is already installed, else an in-memory store behind the same interface | n/a | offline then online, by hand | n/a | another account does not receive it |
| AC8 to AC11 | List, status, edit, retry, delete | grouping by day | create → transcribe (mocked `fetch`) → ready; failed → retry; delete removes the file | by hand, signed in | list query reads only the page asked for | other user's id |
| AC12 | Export format | `journalExport.test.ts` against the vault template | n/a | by hand | n/a | own only |
| AC13 | Stale `transcribing` entry | `isStaleTranscription` | retry accepted after 10 minutes, refused before | by hand | n/a | own only |
| AC14 | Audio deleted after transcript | n/a | `_storage` has no row after `ready` | n/a | n/a | n/a |
| AC17 to AC19 | Refusals | n/a | the table above | n/a | n/a | all rows |
| AC20 | Nothing leaks | n/a | challenge `dayView`, `adminListChallenges` and the planner payload carry no journal field | n/a | n/a | partner, admin |

- **What cannot be automated here, and is said so:** signed-in flows in e2e (guest-only seeding,
  as for challenges); anything iPhone-specific (Playwright's WebKit is not iOS Safari: recording
  format, locking, the wake lock). Those are a pass by hand on the owner's iPhone, with a written
  checklist, and the record will show "by hand" or "not run", never "passes".
- **Performance budgets:** the project has none written (`ENGINEERING_BASELINE.md` B5). Proposed
  for this change: the main chunk's gzip size does not grow by more than 2 kB (the journal is
  lazy-loaded), measured before and after with `npx vite build`. The owner sets any other number.
- **Accessibility:** no automatic checker in the repo. By hand: keyboard path through the sheet
  (the shared focus trap), 44px targets (existing gate extended to `/journal`), the recorder's
  state spoken through a polite live region, the timer not announced every second.

## 4. Build log

Planned steps; each is code plus its tests, suite green before the next.

| Step | What | Tests added | Suite green |
|---|---|---|---|
| 0 | Spike, thrown away. A one-page recorder the owner opens on his iPhone and Android: records 30 s and 10 min, and once more with the tab killed mid-recording, then rebuilds that file from its saved 5-second chunks. The owner runs one script himself that sends each file to Workers AI with his own token (typed with `!` in the prompt, so I never see the value). Measures: is `audio/mp4` accepted, does the rebuilt file transcribe, the real 10-minute file size, the time a 10-minute call takes. Settles A1, A2, A6 and what AC7 rests on | none | |
| 1 | Schema, `journalAccess`, `journal.ts` (access, list, typed entry, edit, delete) | access and refusal tests | |
| 2 | Upload, `createVoiceEntry`, cap, Node action, retry | integration with mocked `fetch` | |
| 3 | `journalModes`, recorder machine, outbox (pure and storage layers) | unit | |
| 4 | `RecordSheet`, mic button on Today, `/journal` page, export. Inputs: `apple-design`, `frontend-design`, `web-design-guidelines` | unit, guest e2e | |
| 5 | `/privacy`, `CLAUDE.md` (journal section and a "Security" section), `.env.example`, `DEPLOYMENT.md` | none | |

### Step 0 results so far (2026-12-05)

Run in Playwright's Chromium with a synthesized spoken entry fed in as the microphone (the
Android and desktop path). Scripts and files are in the session scratchpad, not in the repo.

| Check | Result |
|---|---|
| 30 s recording, WebM/Opus, 32 kbps asked | 6 chunks, 108,855 bytes (about 29 kbps: the request is honoured), decodes with no errors |
| Tab crashed at 24 s, file rebuilt from the chunks saved in IndexedDB | 4 chunks, 72,698 bytes, 20 s recovered, decodes (one truncation warning at the cut) |
| Same two runs with `audio/mp4`, which Chromium now also offers | It is Opus inside MP4 at about 89 kbps: the 32 kbps request is **ignored** in that container (336,558 bytes for 30 s, so about 6.7 MB for 10 minutes) |
| 10-minute WebM recording | running |
| Cloudflare accepts WebM/Opus (30 s; and the crashed-tab rebuild) | 200 in 1.2 s and 1.1 s; 73 and 48 words, text correct, reported duration 30 s and 20.1 s |
| Cloudflare accepts MP4/Opus from Chromium (30 s; crashed-tab rebuild) | 200 in 3.5 s and 1.0 s; same text |
| Cloudflare accepts MP4/AAC, fragmented, 32 kbps (the iPhone stand-in), 43 s | 200 in 2.1 s; 107 words, the whole entry |
| The same stand-in at 10 minutes, 2,262,709 bytes (3.0 MB as base64) in one request | 200 in 22.6 s; 1,470 words; reported duration 600.02 s. No chunking needed at this size |
| Real iPhone (Safari's own MP4/AAC, screen lock, wake lock) | not run: needs the owner's phone. Stand-ins encoded with ffmpeg (AAC in fragmented MP4, 32 kbps: 2.26 MB for 10 minutes) will show whether Cloudflare takes the container and codec, not how Safari behaves |

What this settles: A1 (the container and codec are accepted; Safari's own file is still to be
seen), A2 (a 10-minute file goes in one call, in well under the action's time limit) and the
duration correction (the transcriber reports the true length). A6 stays open for the iPhone:
if Safari ignores the 32 kbps request as Chromium's MP4 does, 10 minutes is about 6.7 MB, 9 MB
as base64, which is untested.

Design change from this: the recorder asks for `audio/webm;codecs=opus` first and falls back to
`audio/mp4` only where WebM is not offered (Safari). The *Flow* line that lists MP4 first for
every browser is superseded by this.

Steps 1 to 2 (backend) and 3 to 4 (client) are independent after step 0 and go to `/orchestrate`.

## 5. Evidence

Not started.

## 6. Pipeline

- CI on `main` already runs lint, unit tests, Convex tests, build and Playwright (Chromium). The
  new tests fall under those commands; no new step is needed for them.
- Missing in CI today, by the baselines: a secret scan and a dependency audit as steps (S13).
  This change adds no dependency. Adding the two steps is proposed as a separate chore, on the
  owner's yes.

## 7. Release

Needs, each on the owner's own yes at the time:
1. A Cloudflare account on the Free plan and an API token (the owner creates both).
2. `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`, `JOURNAL_EMAILS` set on the dev deployment,
   later on prod.
3. `npx convex deploy` (backend first), then the pull request into `main`.

## 8. After release

Not started.

## Done

- [ ] Every acceptance criterion has a passing test and was seen working in a browser
- [ ] All test layers ran, results above
- [ ] Pipeline runs the same checks and is green
- [ ] Reviewed by a second reader
- [ ] Rollback written and tried where it is a migration
- [ ] Docs updated
- [ ] Human approved design and release
- [ ] `/secure` check ran with evidence, live checks ran after release; no Critical or High open unless accepted in words

## Evidence (2026-12-05, merged tree, uncommitted)

Full table, findings and open items: `docs/00-orchestration/runs/2026-12-05-voice-journal/99_SUMMARY.md`.

- Lint, `npx tsc -b`, `npx tsc -p convex/tsconfig.json --noEmit`: exit 0.
- `npm test`: 43 files, 605 passed. `npm run test:convex`: 352 tests; green in 4 of 6 runs, the other 2 failing only in `challengeNudges` / `challengeReopen`, a flake that also shows without the journal tests.
- Playwright, whole suite on a private port: 269 passed, 1 failed (`calendar-sync.spec.ts:154` expects port 5173).
- Build: main chunk 196.86 kB gzip against 198.09 before the feature.
- `/secure`: two Mode B checks per side plus a security review of the merged diff. No Critical or High open. Lows accepted for a one-account journal are listed in the summary.
- Not run: a signed-in flow against a real backend; a real iPhone or Android device.

## Changes to the design made during the build

- Five file refusals of `createVoiceEntry` are returned, not thrown, so the file delete commits (contract Amendment 1).
- "Try again" is capped at 3 a day per entry; at most 5 entries transcribe at once; the seconds reserved are never below a floor from the file size (16,000 bytes per second).
- The recorder prefers WebM/Opus and uses MP4 only where WebM is not offered. A Web Lock marks a live recording so another tab never recovers it.
- The uploader confirms the caller with the server before filing each recording.
- The privacy page is loaded on demand.
