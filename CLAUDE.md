# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # Vite dev server at http://localhost:5173
npm run build     # TypeScript compile + Vite build → dist/
npm run lint      # ESLint check
npm run preview   # Local preview of production build
```

Unit tests run under Vitest (`npm test`, `npm run test:watch`); Playwright covers
e2e (`npm run test:e2e`). CI runs `lint` then `build` on push/PR to `main`.

On Windows the `build` script (`tsc -b && vite build`) fails under PowerShell 5,
which rejects `&&`. Run `npx tsc -b` and `npx vite build` separately there.

## Data safety

`docs/data-safety.md` is the register of actions that can destroy recorded work,
which guards exist, and which gaps are still open. Read it before touching a
delete path, the deep work timer, or anything that writes `deepWorkSessions`.

The one rule underneath it: **worked minutes are sacred**. A task can be
retyped; ninety minutes you actually sat and worked cannot be recovered once the
record is gone. Rules live in `src/domain/workSafety.ts` with unit tests
alongside; behaviour is pinned by `e2e/work-safety.spec.ts`.

## Passwords

Passwords are hashed with PBKDF2-SHA256 (600,000 iterations, `convex/_shared/passwordHash.ts`),
not the Convex Auth default Scrypt: the library checks passwords inside a 1-second mutation and
pure-JS Scrypt took 14.5 s on the Convex runtime (19 Dec 2026). An account still holding an old
Scrypt hash is checked natively in the sign-in action (`convex/passwordLegacy.ts`) and re-hashed
on a match, never while locked out (`convex/passwordUpgrade.ts`). Never move password work back
into pure JavaScript inside a mutation. Record: `docs/features/2026-12-19-password-hash-timeout.md`.

## Design

`docs/design/` holds the mobile and desktop redesign source (one `.dc.html` per
artboard, plus `canvas.json` and PNG previews) and the measured diagnosis that
motivated it. Read `docs/design/README.md` before changing planner layout — it
records which screen owns which feature, and why the mobile tabs currently
render ~2,500px of identical content.

## Deployment

See `docs/DEPLOYMENT.md` for the Convex dev/prod deployment names, the Vercel
project mapping, legacy deployments to avoid, and the pending production setup
steps (auth keys, Google Calendar env vars, domain reclaim).

## Environment

Copy `.env.example` to `.env` and fill in:
- `VITE_CONVEX_URL` (from Convex dashboard - deployment URL)

In the Convex dashboard (Project Settings -> Environment Variables) set:
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_TOKEN_ENCRYPTION_KEY_B64` (32-byte AES key, base64)
- `SITE_URL` (your deployed URL, e.g. `https://ket-deepwork.vercel.app`)
- `GMAIL_SMTP_USER` / `GMAIL_SMTP_APP_PASSWORD` (challenge reminder emails; see
  `docs/DEPLOYMENT.md` step 3)
- `ADMIN_EMAILS` (comma-separated; who may read the admin list of every
  challenge; unset means nobody)
- `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` ("Continue with Google" sign-in; see
  `docs/DEPLOYMENT.md`, "Shipping Google sign-in"). Without them the button
  says Google sign-in could not start; email and password still work.
- `JOURNAL_EMAILS` (comma-separated; who may use the voice journal; unset
  means nobody, which is also the off switch)
- `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_AI_TOKEN` (voice journal
  transcription through Workers AI; see `docs/DEPLOYMENT.md`, "Shipping the
  voice journal")

## Security

Every agent working in this repo reads this section before changing code, and
runs `/secure` on any change that touches what is listed here. Values of
secrets never appear in this file. For everything outside the voice journal
(the whole-repo audit, its open items S4 to S18, the deploy path) see
docs/SECURITY_BASELINE.md (the 2026-11-29 audit; not yet committed on main).

### Access control matrix: sign-in (7 Dec 2026)

| Role | Resource.action | Rule | Enforced by |
|---|---|---|---|
| Anyone | `auth:signIn` reset for an address | at most 3 codes an hour per address, 100 across the site; no account answers like an account | `gateResetRequest`, `claimResetRequest` (`convex/passwordReset.ts`) |
| Anyone | `passwordResetSends` | deny; no public function reads or writes it | only `claimResetRequest` (internal) touches it |
| Google login, verified address | an unverified password user with that address | join it; switch its password off; end its sessions | `claimUnverifiedPasswordUser` (`convex/_shared/authUsers.ts`) |
| Google login, unverified address | any existing user | deny the join; a new user is made | `createOrUpdateUser` |
| Password sign-up | an address a verified (Google) user holds | deny, "This address already has an account through Google" | `createOrUpdateUser` |

### Access control matrix: voice journal

| Role | Resource.action | Rule | Enforced by |
|---|---|---|---|
| Signed out | every `journal.*` function | deny ("Not authenticated"); `access` answers `{ allowed: false }` | `requireJournalUser` in `convex/journal.ts` |
| Signed in, not on `JOURNAL_EMAILS` | every `journal.*` function | deny, "The journal isn't open for this account yet"; no upload URL | `requireJournalUser`, `isJournalEmail` (`convex/_shared/journalAccess.ts`, exact match) |
| Allowed user | create, list, edit, retry, delete own entries | allow, own only | every read through `by_user_and_*` with the caller's id; `ownEntry` on every id |
| Allowed user | another user's entry, by id or list | deny, "Not one of your entries" (same answer as a missing id) | `ownEntry` |
| Admin (`ADMIN_EMAILS`) | journal data | deny; no admin function reads `journalEntries` | `convex/challenges.ts` has no journal read; test "nothing leaks" |
| Challenge partner | journal data | deny; never in a summary | the journal writes no other table; same test |
| Owner of the Convex project, in the dashboard | read rows | possible; stated on `/privacy`; encryption at rest is due before the journal opens to anyone else | not enforced (accepted 2026-12-05) |
| Any client | `journalInternal.*`, `journalTranscribe.run` | not callable | registered `internal*`; test "internal functions" |

### Secrets

| Name | Used by | Lives in | Server only |
|---|---|---|---|
| `CLOUDFLARE_AI_TOKEN` | `convex/journalTranscribe.ts` | Convex env, per deployment | yes; never returned or logged |
| `CLOUDFLARE_ACCOUNT_ID` | `convex/journalTranscribe.ts` | Convex env, per deployment | yes |
| `JOURNAL_EMAILS` | `convex/_shared/journalAccess.ts` | Convex env, per deployment | yes (a list, not a secret, but never sent to the client) |

### Access control matrix: personal reminders (19 Dec 2026)

| Role | Resource.action | Rule | Enforced by |
|---|---|---|---|
| Signed out | every `reminderSettings.*` public function | deny ("Not authenticated"); nothing written | `requireUser` in `convex/reminderSettings.ts` |
| Signed in | own `reminderSettings` row: read, switch, time, `markPlanned` | allow, own only; no user id argument exists | identity-derived `userId`, `by_user` index |
| Signed in | another user's row | deny; no function can reach it | no id argument; test "one user's calls never touch another user's row" |
| Signed in | `markPlanned` for a date other than their local today or tomorrow | deny, "Only today or tomorrow can be marked as planned" | `markPlanned` |
| Anyone with the email's link | `switchOffByToken`: switch that one user's email off | allow, that row only, nothing else; the `/reminders/off` page asks for a tap first | random `unsubscribeToken` per row, `by_unsubscribeToken` index, length check |
| Any client | `claimPersonalReminders`, the send | not callable | registered `internalMutation`; the send is `reminders.sweep` (internal) |
| Cron | send the email | only to the account's own address, at most once per local day | `handledDate` set in the claim transaction |

### Paid calls and their caps

| Call | Who may trigger it | Per-user quota | Global cap or kill switch |
|---|---|---|---|
| Cloudflare Workers AI, `@cf/openai/whisper-large-v3-turbo` | an allowed user, through `createVoiceEntry` or `retryTranscription` | 1,800 s of audio per UTC day (`journalUsage`), reserved in the same mutation that schedules the call (the claimed length, never less than the file's size at 16,000 B/s) and corrected to the reported length; past it the entry is held; at most 5 entries transcribing at once (`MAX_TRANSCRIBING_ENTRIES`, more are held); at most 20 held entries; 3 automatic tries per run; "Try again" sends one entry at most 3 times per UTC day (`MAX_MANUAL_RETRIES_PER_DAY`, counted in `manualRetryDay`/`manualRetries`; the 4th is refused with "This entry can't be transcribed again yet" and schedules nothing; a retry that ends held does not count) | the Cloudflare account stays on the **Free plan**, which fails past its daily allowance and never bills: that is the spend cap. Source: [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), read 2026-12-05: "If you exceed any one of the above limits, further operations will fail with an error"; the free allocation is 10,000 Neurons a day, at 46.63 neurons per audio minute for this model. Unset `JOURNAL_EMAILS` to stop new calls without a deploy; tries already scheduled still run, unless `CLOUDFLARE_AI_TOKEN` is unset too |

A manual retry ("Try again") on the same UTC day the entry's seconds were
reserved under does not reserve them again: the entry already counts them
once, under `usageDay`. So a retry on that day sends the same audio to the
transcriber without charging the allowance a second time. This is bounded by
`MAX_MANUAL_RETRIES_PER_DAY` = 3 runs per entry per UTC day, each of at most 3
tries, and it is accepted because charging every retry again would make one
provider outage use up the day's allowance for audio that never became text,
while the cap, the in-flight limit and the Free-plan spend cap keep the
uncounted calls small.

### Uploads

An upload is attached to an entry only by a `createVoiceEntry` call that
succeeds. The file refusals are returned and delete the file (except "That
recording belongs to another entry", which keeps it). An upload whose
`createVoiceEntry` call **throws** (a bad `clientId`, date, mode or
`recordedAt`, or a caller who is signed out or not listed) is left in storage
like any other unattached upload: slice 1 has no sweep for them.

## Architecture

**Deepblock** is a React 19 + TypeScript SPA (Vite 7, React Router 7, Tailwind CSS 3) backed by Convex (database + auth + server functions).

### Signing in

A visitor who is not signed in sees `LoginForm` on `/` (the welcome line,
"Continue with Google", email and password, "Forgot password?", and a quiet
"Try without an account" that sets the session-scoped guest flag). Providers
live in `convex/auth.ts`:

- **Google** (identity scopes only; the Calendar connection is separate).
  Which user a Google login joins is `convex/_shared/authUsers.ts`, Convex
  Auth's `createOrUpdateUser` reproduced with one change: a Google-verified
  address joins the single *unverified* password user with that address, whose
  password is then switched off and whose sessions end (the real owner keeps
  their data; whoever registered the address first loses the way in). The
  other order is refused: a password sign-up with a Google user's address gets
  "This address already has an account through Google".
- **Password** with `reset`: an 8-digit code by email, 15 minutes
  (`convex/passwordReset.ts`). `gateResetRequest` runs *before* Convex Auth,
  because the library saves a new code (cancelling the last) before any
  send-time check: no account → answered as if sent; 3 per address per hour
  and 100 per hour across the site, each refused with a sentence. A completed
  reset verifies the address, so Google then links to it.

Tests: `convex/authAccounts.test.ts`, `e2e/first-screen.spec.ts`.

### Data flow

- **Guest users**: state lives in `localStorage` under key `deepblock_state_v1`
- **Signed-in users**: same localStorage is used as a cache, synced to Convex via `src/storage/`
- `src/storage/localStorageState.ts` is the single write gateway - it handles both localStorage and Convex upserts

### Cross-device sync (`usePersistentState`)

localStorage is the source of truth; Convex is how devices agree. Four rules
carry the whole design, and each exists because of a specific failure:

1. **Reads are split hot/cold.** `plannerDays.getRecent` (last `HOT_WINDOW_DAYS`
   = 14) and `getArchive` (everything older) are two subscriptions over the
   `by_user_date` index. A Convex query re-runs when its read set changes, so
   the old single `getAll` re-read the *entire* history on every task tick —
   ~610 KB × every edit, growing forever, which is how the free-tier I/O budget
   was blown in June 2026. Editing today now invalidates only the recent window.
   `getAll` still exists for `/restore`; do not point live sync back at it.
2. **Writes are only dirty days, capped.** `update()` marks edited dates
   pending; `buildDaysSyncPayload` sends at most `MAX_DAYS_PER_SYNC` = 25 of
   them, newest first, and a backlog drains over paced passes. The original
   one-shot migration sent everything in one mutation and overran the quota
   mid-upload.
3. **A failed write never clears its pending flag.** This is what preserved
   2.5 months of edits through the 2026-06→09 outage.
4. **Hydration reconciles.** Any day held locally that the server has never
   received is queued for upload (skipping empty days via `isEmptyDay`). Without
   this, a day whose pending flag was lost is stranded on one machine forever,
   looking healthy there and not existing anywhere else — the worst shape a sync
   bug takes. Days are never deleted server-side, so "local has it, remote does
   not" is unambiguous.

5. **A row skipped for the echo window is looked at again.** After a write this
   device ignores the same day's remote row for 3 seconds (its own echo). Another
   device can write in that window, and Convex never re-delivers an unchanged
   row, so the apply effect re-runs once the window closes (`reapplyTick`).
   Without it a tick from the phone was lost and the laptop's next edit erased it.

Conflicts are last-write-wins on a client-stamped `updatedAt`, guarded on both
sides (`isStaleWrite` on the server, `isRemoteDayStale` on the client).

**Any change to a sync payload is a two-sided deploy** — the client ships via
Vercel on push to `main`, the backend only when someone runs `npx convex
deploy`. Shipping one without the other silently breaks all sync; see
`docs/DEPLOYMENT.md`.

### Picking up a new release (`src/update/`)

No service worker. An open page (a tab left for days, the home-screen app iOS
keeps in memory) used to run old code until someone refreshed it. Now every
build is stamped by the `buildVersion` plugin in `vite.config.ts`: the id is
compiled in as `__BUILD_ID__` and written to `/version.json`. `useAutoUpdate`
(mounted in `App`) fetches that file, uncached, on return to the foreground,
on `online` and every 5 minutes, and reloads when the ids differ. The rules
are pure in `autoUpdate.ts` and unit-tested: never over a typed draft, a
focused field, an open sheet or toast, or a running focus block (`hasUnsavedDraft`: only fields the user edited
that sit in a `<form>` or under `data-draft` count, because the timer's label
is never empty); at once on foreground, otherwise on a route change or after a
quiet minute; one reload per build id (sessionStorage), so a lagging CDN
cannot loop it; a failed check is no news; off under the dev server ("dev").
A new unsubmitted text field outside a `<form>` needs `data-draft` on a
parent. This does not remove the two-sided deploy rule below: the previous
client still runs until its next check, so a backend change must tolerate it.

### Core state shape (`src/domain/types.ts`)

```
AppState
  days: Record<ISO-date, DayState>
  habitDefinitions?: HabitDefinition[]
  monthTitles?: Record<string, string>
  activeDays?: string[]          ← streak computation
  identityStatement?: string     ← Atomic Habits "I am X" declaration
  depthPhilosophy?: 'rhythmic' | 'journalistic' | 'bimodal'  ← Cal Newport
  deepWorkGoalHoursPerWeek?: number   ← weekly deep work target (default 20)

DayState
  date, tasks: Task[], deepWorkSessions, habitCompletions, sleepHours, mood

Task
  id, title, isDone, sectionId, date
  parentId?      ← subtask; completing parent auto-completes children
  scheduledAt?   ← "HH:MM"; opt-in anchor for externally fixed times only
  durationMinutes?    ← the planned cost, from the ladder in durations.ts (an
                         off-ladder value is kept, never rewritten); drives the
                         focus-block progress row and the day gauge
  manualLoggedMinutes?  ← LEGACY hand-logged total; still read, never written
                           (hand-logged time is now a manual DeepWorkSession)
  isShallow?     ← marks logistical / non-deep work (Cal Newport)

DeepWorkSession
  id, label, durationMinutes, startedAt, finishedAt?
  taskId?        ← task the block was worked against (earned progress)
  source?        ← 'manual' = self-reported; absent = earned on the timer
  loggedAt?      ← when a manual claim was made (manual only)
  ← recorded when a countdown completes, when an away block is claimed,
    or when work is logged by hand
```

The running block is mirrored into `localStorage` under
`deepblock_active_block_v1` (`src/storage/activeBlock.ts`) so it outlives the
tab — see feature 8 below.

`sectionId` is one of: `mustDo | morningRoutine | highPriority | mediumPriority | lowPriority | nightRoutine | sideQuest`.
The first four are the groups of Today's one list (Top 3, High, Medium, Low):
priority is the `sectionId`, and order within a group is array order. The
other three are sections of older days.

### Today and the calendar

Time belongs to Google Calendar; the planner keeps what a calendar cannot.
Today shows no events (they made it busier than it needs to be): `DayPlanner`
reads only the connection (`useCalendarConnection`, which fetches no events).
The day's events live on `/calendar` (`CalendarSyncPage`): its "Your day" card,
above the connection and calendar picker, shows one whole day at a time with
← Today → (`CalendarTimeline` with `wholeDay`, via `useCalendarDay`). Without
`wholeDay` the timeline still folds to now and the next two
(`calendarWindow` in `src/domain/calendarWindow.ts`). An expired Google
connection shows on Today as one "Reconnect Google" line, from `useTaskSync`'s
`reconnect` status.
`DayPlanner` renders, top to bottom: `DayHeader` and one list, "Today's list"
(`PriorityList`): four groups under thin labels (`h3` over a hairline), Top 3
(`mustDo`, with its three pips, "n of 3 done" and rows numbered 1 to 3), High,
Medium and Low (each with "~Xh left" when it has open timed work), all four
always shown, an empty one as a dashed drop zone ("Nothing low today. Drop a
task here."). Each group is a `SectionColumn` in its `group` variant (no
collapse, no add field). One add field ends the list, naming the group the
next task joins ("Add a task (goes to Medium)"). Days planned before the minimal rewrite still show their morning,
night and side-quest sections below the list whenever they hold tasks —
never hidden, never migrated.

**The first three are the Top 3, always.** `applyTop3Rule` in
`src/domain/priorityList.ts` (pure, unit-tested in `priorityList.test.ts`):
reading the list in display order, the first three roots are `mustDo` and no
other root is; an extra Top 3 task goes to the top of High, a free seat pulls
the first root of High, else Medium, else Low, onto the end of the Top 3;
subtasks travel with their root; done tasks hold their seat. It runs only
inside the structural handlers in `useTaskHandlers` (add, add above/below,
delete, abandon, move, drop, reorder, subtask to task, fill from yesterday,
priority change), in the same state update; never on render, hydration,
sync, a tick or a remote change. So an old day rewrites nothing until it is
edited. A move passes `moved`, so the rule never undoes it: a task moved out
of the Top 3 is not pulled straight back, and one moved into a full Top 3
takes the third seat. With three tasks or fewer every task is the Top 3, so
sending one elsewhere moves nothing and says so ("Still in the Top 3. With
three tasks or fewer, every task is in the Top 3.", `isHeldInTop3`; the
Priority choice shows the same hint). The list fills three at a time
(`groupForNewTask`, owner's rule of 10 Dec 2026): a new task goes to the
first group, in list order, holding fewer than three roots (done ones count),
so tasks 1-3 are the Top 3, 4-6 High, 7-9 Medium, 10-12 Low and every later
one Low; the add field names the group ("Add a task (goes to Medium)"), and
moving it is the person's call. "Fill from yesterday" still puts the rest in
High. "Add task above/below" keeps
the neighbour's group, and in the Top 3 the new task stays where it was put
(`insertBeside`). A subtask made a task never takes a Top 3 seat from anyone
(`detachSubtask`). The edits themselves are pure functions beside the rule
(`dropRoot`, `moveToPriority`, `moveWithinGroup`, `copyFromDay`); a drop or a
priority change is undoable, and a drop that moves nothing leaves no Undo.
**Undo of a move restores only that day's task order** (`restoreDayTasks`),
never a session or another day, and any change that arrives from another
device voids a pending Undo (`isForeignChange` in `useUndoableActions`).
Every row of the list keeps the rank's column, empty outside the Top 3, so
the checkboxes of all four groups line up; under 360px the column goes and
the Top 3 rank is drawn inside the title. "Top Three cleared" still plays the
`dayComplete` chime; the old Top 3 card, its "+ Add" and its "Top Three
Priorities complete" banner are gone.

There is no block schedule, day setup, sleep window or NOW card any more
(`sectionTimeBlocks.ts`, `useDayBlockEditor`, `useTimeAwareness` were deleted).
A task gets a time by being **scheduled**: `ScheduleChip` → `ScheduleSheet` →
`scheduleTask`, which writes a real event with a 10-minute popup reminder, so
the calendar does the reminding on every device. `Task.scheduledAt` mirrors the
event's start. Without a connection the sheet still sets a plain time and says
no reminder comes with it.

`useWorkLog` copies each finished, earned (`source !== 'manual'`) session from
the last 36h to the "Deepblock log" calendar. It is driven by recorded sessions,
not the timer callback, so away-block claims and other devices are covered too;
the server derives the event id from the session id, so re-sending is a no-op.

**Tasks are mirrored into Google Tasks, both ways.** Every task on the open day
is a Google Task in a "Deepblock" list, due on its day — which is how it shows
on Google Calendar with a checkbox. `useTaskSync` sends the day's tasks
(`id`, `title`, `isDone`, `parentId` only) 1.2s after the last edit, on
foreground and every 2 min, to `tasks.syncDayTasks`, which reads the same day
from Google and reconciles with `planTaskSync` (`convex/_shared/taskSync.ts`,
pure). Each `googleTaskLinks` row keeps the last state both sides agreed on;
the side that differs from it is the side that changed, and the planner wins a
tie. A pull is applied by `handleApplyRemoteTaskChanges` and only recorded as
agreed once the planner echoes it back. Three rules: **a sync never deletes**
(a planner delete calls `tasks.removeTask` once Undo has expired, exactly like
`unscheduleTask`); **a Google delete leaves the planner task alone** (the link
is marked `remoteGone` and the task is never re-sent); **sync is off while
hydrating** (`isHydrating`), because a half-loaded day is not the day. The
Tasks scope was added after the first connections, so `connectionStatus.tasksEnabled`
is false until the user reconnects; `/calendar` and Today both say so.

### Accountability challenge

One to eight people (`MAX_MEMBERS` = 8), one season (e.g. 1 Oct → 31 Dec),
each with their own goals and "don'ts", and one act a day: **Lock in today's plan** before a morning deadline.
A **Check in** in the evening is optional. It replaces a WhatsApp thread; WhatsApp stays
the ping (the Share button hands a prefilled line to the Web Share sheet, or
copies it), the app is the record.

**What a full day is (29 Nov 2026).** A day counts when the member showed up,
by locking in or by checking in, and the day holds at least one task (private
ones count; finishing them is not required). The rule is pure in
`convex/_shared/challengeDayRule.ts` (`summaryTaskCount`, `showedUp`,
`dayCounts`), read from the three counts every stored summary has always
carried (`top3`, `tasksTotal`, `privateCount`), and shared by both sides: the
server refuses `lockInPlan` and `checkIn` on a day with no task (code
`noTasks`, "Add at least one task before you lock in"), and the client scores
head to head, the run, the grid and Review with it (`dayCellState`: `full`,
`noTasks`, `none`, `future`). It is a read rule: a past day stamped on an
empty list stops counting and no `challengeDays` row is rewritten. The summary
is the latest one published, so deleting every task after locking in un-counts
the day. Before this a full day needed both acts and neither needed a task.
Nothing chases the check-in: no reminder email, no "you owe a check-in", no
countdown to its deadline, and a nudge is only for a member who has not shown
up. Inactivity is unchanged and still reads the raw stamps, so no past day can
close a challenge; an empty day can no longer produce a stamp. Wherever a
passage below still speaks of two acts or of chasing the check-in, this
paragraph wins. Record: `docs/features/2026-11-29-full-day-needs-tasks.md`.

**The planner stays private.** The partner never reads `plannerDays`. What
they see is the `summary` the member's own client publishes into
`challengeDays` — Top 3 titles with done state, every other visible task's
title with done state (`tasks`, added 7 Nov 2026; older rows carry only the
done/total counts, which are still sent), a
count of private tasks, earned deep-work minutes, habits done/total — built by
`buildChallengeSummary` in `src/domain/challenge.ts` and sent by
`useChallengeSync` (the `useTaskSync` shape: 1.2s debounce, foreground
refresh, off while hydrating). `Task.isPrivate` keeps a task out of the
summary: counted, never titled, still mirrored to the user's own Google Tasks.
Every function in `convex/challenges.ts` derives the caller from the identity
and checks membership; the partner view (`dayView`) never carries reminder
bookkeeping or a `userId`. Only the member's own today is published:
`syncDaySummary` drops any date more than a day from their local today,
`lockInPlan` takes today only and `checkIn` today or yesterday, and the
planner syncs only while it shows today, so browsing another day never
rewrites what the partner saw.

**Many challenges, each private.** A user may be in any number of active
challenges at once (`MAX_ACTIVE_MEMBERSHIPS` = 20; the 21st is refused; a
row they left does not count), each with its own members, at most eight.
Nothing returned for one challenge says a member is in any other: no count,
no name. The summary is
published once and fanned out: `syncDaySummary` keeps its args and writes the
row in every active challenge whose span covers the date. The lock-in is one
act for the whole day: `lockInPlan` without a `challengeId` stamps every
active challenge, with one it stamps that one. Check-in and nudge are per
challenge, because don'ts and partners differ, and every other write takes a
`challengeId` and goes through `requireMember` ("You are not in this
challenge", "This challenge has ended"). Those changed function arguments
make this a two-sided deploy: backend first (`npx convex deploy`), then push
`main`; see `docs/DEPLOYMENT.md`.

**Groups.** Every read returns `others`: every other active member in join
order (`joinedAt` ascending), each a `memberView` with a `key` (the member
row id, the only identifier of another member that leaves the server) and
`isCreator`. `partner` stays in every return, equal to `others[0]`, so the
client built for two keeps working against this backend; `challengeView`
adds `memberCount`, `capacity` (8), the warned member's `memberKey` and
`displayName`, `reopenedDate` and `closedSpans`. `dayCards` and `todayCards`
take optional `otherDates: [{ key, date }]` and `history` optional
`otherToDates: [{ key, toDate }]`, because each member is on their own clock;
a member without an entry is read at `partnerDate` (`partnerToDate ?? toDate`).
`myChallenges` returns the open `invite` while seats remain. Any active member
may invite; one seat per link; the ninth is refused with "This challenge is
full (8 members)". A link whose maker has since left or been dropped is dead:
`invitePreview` returns `notFound` and names nobody (a former member's name
and lists are never shown), and `acceptInvite` refuses it ("This invite link
is no longer valid"). With seats free but `MEMBER_ROW_BOUND` rows already
kept, a newcomer is refused with "This challenge cannot take new members"; a
former member, whose row is among them, can still return. One `membersOf` (`convex/_shared/challengeMembers.ts`,
bounded at `MEMBER_ROW_BOUND` = 64 rows, active and former) serves both
`challenges.ts` and the sweep; the pure rules are in
`convex/_shared/challengeGroup.ts`. Added 11 Nov 2026 as a backend-first
deploy: every old argument is still accepted and every old field keeps its
name, type and meaning, so deploy the backend before the group client.

On the client, `src/domain/challengeGroup.ts` holds the group rules (pure,
tested): `othersOf` (falls back to `partner` when `others` is absent),
per-member dates, `groupCountLabel` ("3 of 5 others locked in"),
`othersWho`, `leaveSentence`, `seatsLeftLabel`, closed days
(`seasonCellState`, `countedDates`) and reopen bounds. The hooks send
`otherDates`/`otherToDates` only for a group (two or more others), so a
two-person challenge sends exactly what it always has. Two people read as
before: "your partner", one mark beside yours, "Head to head". From three,
the screens say "the others" and count.

**A challenge may be solo.** `createChallenge({ solo: true })` stores
`challenges.solo`, and `challengeView` returns `solo` (absent reads as
false, so every older row is two-person). It only says "nobody is expected":
lock-in, check-in, inactivity, reminders and deletion run as for any
one-member challenge, and a nudge still says "Nobody has joined yet". An
invite still works, and `acceptInvite` sets `solo: false` in the same
mutation that adds the partner, so from then on it is a two-person challenge
in every view. A partner leaving never makes it solo again. On the client
it is the "Just me" choice in step 1 of `/challenge/new` (beside "With
others", the default). While a solo challenge has nobody in it, the
dashboard's partner slot is one quiet "Invite someone" that reveals the
usual invite link, head to head is "Your season" with your row only, and
the Today block and the list say "Just you" where a partner's mark would
be (`othersWho` in `challengeGroup.ts`); a challenge with others expected
and still alone keeps "Nobody has joined yet" and says "Waiting for
someone to join".

**Days left and the countdown.** Every running or upcoming dashboard leads
with the days-left headline (`daysLeftHeadline`, the `numeral` type style)
and under it one line counting down to the plan deadline ("Lock in by 10:00",
then "Plan deadline 10:00 passed · you can still lock in today", then "Done
for today" once you have shown up), both from `src/domain/challengeCountdown.ts`, on your own
clock. The dashboard ticks every second through `useSecondTick`, armed only
while a deadline is ahead and the tab is visible; the Today block and the
list stay on the minute tick ("2h 14m left", "Day 22 of 92 · 70 days
left"). The line is a `role="timer"`, which is not announced on change, so
a screen reader is never read every second.

**Refusals are sentences.** Every expected state (validation, invite states,
"not in a challenge", nudge rules) throws `ConvexError({ code, message })`
through `fail()`, because Convex redacts a plain `Error` to "Server Error" in
production. `challengeErrorMessage` shows `data.message`; nudge rule refusals
carry `code: "nudgeRule"`, which the card shows as a quiet status. Only
"Not authenticated" stays a plain `Error`.

**Tables** (`convex/schema.ts`, validators shared via
`convex/_shared/challengeValidators.ts` so arg and table cannot drift):
`challenges` (span, local deadlines, `status` — the cron's one switch, with
`endedReason` and `endedAt` once it ends, and a legacy inactivity `warning` while
active), `challengeMembers` (one per user per challenge, indexed
`by_user_challenge`, with an IANA `timezone` refreshed on every sync, because
members are in different zones, the member's own `goals` and `donts`,
`joinedDate` and `lastActedAt`, and `leftAt`/`leftReason` once they left or
were dropped), `challengeInvites` (7-day token, one seat),
`challengeDays` (one row per member per day: summary, `planSetAt`,
`checkinAt`, note, `dontsBroken`, `goalsKept`, `remindersSent`, and on the
nudger's row `nudgesSentAt` and `nudgesByMember`). `challenges` also carries
`reopenedDate`, `reopenedAt` and `closedSpans` once reopened. The summary
may carry `plannedMinutes` and `doneMinutes` (whole minutes planned and
earned by ticks, the `computeDayCompletion` rule, private tasks included);
both are optional, because old rows and old clients lack them.
Legacy `shareTokens` is untouched. A season runs at most 366 days, and the
check-in deadline must fall after 21:30, where the evening starts and plan reminders stop.

**Leaving.** Nothing is deleted. A member who leaves keeps their row, marked
`leftAt` and `leftReason: "left"`: a former member, invisible to every read
and write as a member (they see nothing of it, the others no longer see
them). An invite brings them back to the same row (same key, name, join
order, goals and don'ts with their ids, and their old days reappear); only
`joinedDate` moves to their today, so inactivity counts from the return. The
creator leaving hands the role (`createdBy`) to the remaining member with the
earliest `joinedAt`, and the challenge runs on. The last active member
leaving ends it (`"allLeft"`) and keeps their row active, so they can still
read and reopen it. A warning naming the leaver is cleared. `"creatorLeft"`
is no longer written; old rows with it stay valid. Season end is
`"seasonOver"`, `endChallenge` by hand is `"manual"`.

**Inactivity: warn after 1 missed day, drop after 3** (owner's rule of 7 Dec
2026; pairs drop the quiet member too since 9 Dec 2026). The sweep judges each active member on their own clock over full
local days only (yesterday backwards, never today), from the latest of the
start, the day after they joined (the join day never counts) and the day
after the latest reopen. A day with no lock-in and no check-in is missed, and
a day with no row at all counts the same. Nobody is warned or dropped before
their plan deadline, or on a day they already acted (until then they may
still check in for yesterday). One missed day puts a `warning` on **the
member's own row** (`challengeMembers.warning`), so any number can be warned
at once. The quiet member gets an email, and so does the partner in a
two-person challenge; a group of three or more sees it in the app only
(`challengeView.warnings` lists every warned member; `warning` is one of
them, the viewer's own first, for older clients). A warned member keeps
getting plan and check-in reminders, and their next lock-in or check-in
clears the warning in the same mutation. Three missed days in a row, at
least two full days after the warning's day, drop the member from any
challenge with two or more active members (`DROP_MIN_MEMBERS`): `leftAt`,
`leftReason: "inactive"`, the creator role handed over if it was theirs, a
"dropped" email to everyone (an invite link brings them back with everything
kept), and the others carry on; a pair becomes one member who can invite
again. A member alone in a challenge closes it (`"inactive"`), and so does a pass
in which everyone left would be dropped: the sweep judges every member before
it acts, so nobody becomes a former member of a challenge that then ends. A reopen
clears every member's warning. `challenges.warning` is the legacy single
slot, no longer written; the next sweep moves one onto the member's row with
two fresh days. The rules are pure in `convex/_shared/challengeInactivity.ts`
(`countableDates`, `inactivityFrom`, `missedRun`, `inactivityDecision`,
`inactivityJudgeable`).

**Reopening.** `reopenChallenge({ challengeId, endDate? })`: the creator (the
current `createdBy`, an active member) reopens an ended challenge with
everything it recorded. Refusals: "Only the creator can reopen a challenge",
"This challenge is already running", the 20-challenge cap, "This challenge
no longer exists". The end date is `endDate ?? the old one`; it must be on or
after every active member's today (else code `needsEndDate`, "Pick an end date
from today on", and the client asks for one), not before the start, and at
most 366 days from the reopen day ("A season runs at most 366 days from
today"; the original start may be older). One patch: `status: "active"`,
`endedReason`, `endedAt` and `warning` removed, `endDate`, `reopenedDate`
(the reopener's local date), `reopenedAt`, and `closedSpans` extended with
the stretch it spent ended (from the end date, or the day after when someone
locked in or checked in that day, to the day before the reopen; none for a
reopen the same day; the newest 20 kept). No member row and no day row
changes; former members stay former. Every other active member gets one
"running again" email, scheduled from the mutation.

Known limits, accepted (11 Nov 2026):
- A reopen checks only the creator against the 20-challenge cap, so it can put another member over 20 active challenges.
- Former-member rows count in the newest-50 `by_user` window `allMemberships` reads, so a person who left many challenges sees fewer old ones.
- `deleteChallenge` (creator or admin, ended only, guard unchanged) now removes the days of up to eight people, former members included.
- `reopenedDate` is the reopener's local date; members in other zones may be a day apart from it.

**Goals and don'ts are per member.** Each member sets theirs on create or
join and edits them any time (`updateMyCommitments`); the other members read
them via `memberView` and cannot change them. A removed don't is archived
(`archivedAt`), never deleted, and an edited one keeps its id, so every
`dontsBroken` id resolves forever (`resolveDontTexts` in
`src/domain/challengeCommitments.ts`). `challenges.goals`/`donts` are legacy,
never written again: a creator whose member row has no lists falls back to
them (`memberCommitments`), which is the whole migration; a hand-over first
writes such a creator's legacy lists onto their own row, and empty lists
onto a successor whose row has none, so the fallback never moves to the new
creator.

**Editing the dates.** `updateSpan` corrects the start, the end and,
optionally, the two deadlines of a running season. Only a member may call it,
and only while the challenge is active. Only the creator (the current
`createdBy`) may change the dates ("Only the creator can change the dates").
The span and deadline checks are the ones `createChallenge` makes, from one
helper (`assertSpan`), except that a reopened season's 366 days run from its
`reopenedDate`, not its start ("A season runs at most 366 days from the day
it was reopened"), so it stays editable past a year from the start. The end cannot move before any active member's local
today, because the season-over sweep would end it at once. The start cannot
move past the first day on which any member, former members included, locked
in, checked in or marked a goal or don't, because `history` reads from the
start and those days would vanish ("The start can't move past 24 Oct, when
the first lock-in, check-in or mark was recorded"), nor past the first closed
stretch ("The start can't move past 5 Oct, when the challenge was closed").
No `challengeDays` row is deleted or changed, and `status` is left alone.

**Daily marks.** Goals have ids now, like don'ts: minted `goal-<ms>-<n>`,
kept through edits, archived when removed. A member row written before that
holds plain strings; `normalizeGoals` reads the one at index `i` as
`goal-legacy-<i>`, and the member's first `updateMyCommitments` stores those
ids for real, so a mark made before the edit still resolves after it.
`memberView` (and the result of `updateMyCommitments`) carries goals twice:
`goals` is still `string[]`, the active texts, so a client built before ids
keeps rendering through a deploy; `goalItems` is the list with ids, archived
ones included, like `donts`. New client code reads `goalItems`.
`markDay` records, any time during today or yesterday on the member's own
clock, which goals they kept (`goalsKept`) and which don'ts they broke
(`dontsBroken`). It writes only the lists it is given and nothing else on the
row; a missing row is created with an empty summary and no acts. A mark is
not one of the two daily acts: it never calls `recordAct`, so it neither
clears a warning nor saves a member from inactivity. `checkIn` takes an
optional `goalsKept` too; left out, the day's marks stay. The partner's
`dayView` carries `goalsKept`.

**Reads are split hot/cold here too.** `myChallenges` (every membership,
active first, at most 50), `dayCards` (one challenge) and `todayCards` (every
active challenge's today in one subscription) are small and live; `history`
returns one challenge's whole season and callers pass `toDate = yesterday`,
so today's debounced writes never invalidate it. `history` takes a date per
member, `toDate` for the viewer, `partnerToDate` for the first other member
and `otherToDates` for the rest, because each one's yesterday is on their own
clock; with one date a member a day ahead leaves a hole in the grid. Reads accept an ended challenge, so a finished
season stays readable, read-only; writes see only an active one, so an ended
season never blocks the next. (The single-challenge `myChallenge` is gone;
the client reads `myChallenges` through `src/hooks/useChallenges.ts`.)
`adminStatus` and `adminListChallenges` give an
`ADMIN_EMAILS` address a read-only list of every challenge with its active
members' emails and last activity, and a count of `formerMembers`.

**Personal reminders: one "plan your day" email for everyone else**
(`convex/reminderSettings.ts`, rules pure in
`convex/_shared/personalReminders.ts`, record
`docs/features/2026-12-19-personal-reminders.md`). A `reminderSettings` row
per user is made **switched on** the first time a signed-in planner opens
(`touch` with the device timezone, from `usePersonalReminders`); later
`touch` calls only refresh the timezone and `lastSeenAt`, never `enabled`, so
switching off sticks. When today or tomorrow gets its first task, the client
calls `markPlanned` (server time, once per date, newest 14 kept). The email
goes at the median first-task time of the last 14 planned days plus 30
minutes, or at the user's fallback time (08:00) with fewer than 3 morning
stamps; never after 21:00; at most once per local day (`handledDate`, set in
the claim). It is skipped when today already has a task in `plannerDays`,
while the user is in any running challenge (that challenge's plan reminder
covers it), and for anyone unseen for 14 days. The same `reminders.sweep`
runs `claimPersonalReminders` after the challenge claim. "Daily reminder" in
the account menu, or the email's `/?reminders=open` link, opens
`DailyReminderSheet` (switch and fallback time); the email's
`/reminders/off?token=` link (`ReminderOffPage`, `switchOffByToken`) switches
it off without signing in, after one tap. Only a day seen going from no
tasks to its first task during the visit is stamped, and a challenge counts
only between its start and end dates. New functions and a new
table: backend deploy first, then the client.

**Reminders are email from the user's own Gmail** (`convex/email.ts`, a
`"use node"` nodemailer action; swap to Resend in `send()` once a domain
exists). `convex/crons.ts` runs `reminders.sweep` every 15 minutes:
`challengesInternal.claimDueReminders` decides *and records* in one
transaction (a failed send costs one email, never doubles one), then the
action sends. The rules are pure in `convex/_shared/challengeReminders.ts`:
after the plan deadline every 120 min, four at most, until 21:30 local and
only while the member has not shown up; nothing is sent for the check-in
(29 Nov 2026); each judged on the member's own clock.
One missed act, one email: the caps and spacing are judged per row, but the
sweep groups by member, so someone owing the same lock-in in three challenges
gets one plan email naming all three, and `remindersSent` is recorded on every
row it covers. Inactivity runs first in the same pass, and a challenge it
closes gets nothing further. Every email links to `/challenge/<id>`. The
check-in reminder names the challenge's own deadline ("Check in before
22:00"; "midnight" only for 23:59, the earliest deadline when one email covers
several challenges), and says "your partner" for two people, "the group" for
three or more. `nudgePartner({ challengeId, memberKey? })` schedules one email
from inside the mutation to one other member: `memberKey` names them (another
challenge's key, or one's own: "They are not in this challenge"); without it
the target is `others[0]`, as the two-person client expects. Up to three per
target per nudger-local day, at least an hour apart, only while the target
has neither locked in nor checked in today ("They have already shown up
today"; pure rules in `convex/_shared/challengeNudges.ts`,
shared with the button). The per-target times are
`challengeDays.nudgesByMember[key]` on the nudger's row (returned by
`todayCards` as `mine.nudgesByMember`); `nudgesSentAt` still gets every nudge
of the day, so the two-person client's count stays right; a row from before
per-target bookkeeping counts its legacy list for `others[0]` only; legacy
`nudgeSentAt` reads as one.

**Routes and entry points.** Hooks: `useChallenges()` (the list),
`useChallengeDetail(id, now)` (one challenge plus every member's today:
`others`, each `{ member, date, day }` keyed by `member.key`),
`useTodayCards(active, now)` (every running challenge's today, one
subscription, each row with the same `others`) and
`useChallengeHistory(id, toDate, partnerToDate, otherToDates)`, all in
`src/hooks/useChallenges.ts`; the strings for state (row marks, what you owe,
the ended and warning sentences, the Today pill) are pure in
`src/domain/challengeList.ts`. Every challenge route shares
`ChallengeChrome` (account menu, tab bar, sign-in form for guests).
- `/challenge` (`ChallengeListPage`): one row per challenge, running first
  (name, "Day 22 of 92", you and your partner as ✓/– marks with words, or
  in a group your mark and "3 of 5 others locked in", a "Warning" badge),
  then ended ones with the sentence for how they ended ("Ended 3 Nov · Kin
  left" for a legacy `creatorLeft`, "Ended 3 Nov · everyone left", "Closed 3
  Nov after several days without a lock-in or check-in", "Season over", "Ended by
  hand"). "New challenge" and "Join with a link" (inline). With none, an
  invitation. No redirect with one.
- `/challenge/new` (`ChallengeCreatePage`): two steps. Name, "With others"
  or "Just me" (the hint says a link seats one person and a challenge holds
  up to 8), length (30 / 90 / 365 days or custom dates), deadlines folded
  under "Deadlines"; then goals and don'ts (optional), display name under
  "Advanced". Opens the new dashboard.
- `/challenge/:id` (`ChallengeDetailPage` → `ChallengeDetail`): the first
  screen is the header (name with Rename; "Day 22 of 92 · plan by 10:00 ·
  check in by 23:59", then "Reopened 11 Nov" once reopened), a warning
  banner when the warning is yours (or names someone no longer listed), and
  one Today surface: your `MemberRow`, one full-width button for your next
  act (Lock in, disabled with "Add a task to today first." while the list is
  empty; then a quiet "Check in (optional)" / "Edit check-in"), then one `MemberRow` per
  other member in join order, keyed by `memberView.key`, each with its own
  Nudge (`nudgePartner` with `memberKey` in a group, none for two; its
  allowance from `nudgesByMember[key]` via `nudgeTimesFor`) and the warning
  sentence on the warned member's row. Two people keep Share in the
  partner's row; a group shares once, below the rows. While seats remain any
  member has a quiet "Invite someone" with "3 seats left"; at 8 it is gone.
  Then, un-carded: head to head ("Everyone so far" in a group: a row per
  member, you first, join order, no ranking; full days and run, "A full day
  is a locked plan and a check-in."), the `SeasonGrid` (a `<table>`; two
  people get two marks a day, yours left; a group gets one member's marks at
  a time, picked in a "Marks for" menu, while each cell's screen-reader text
  names every member's state; each state is a shape: filled = full day, grey ring =
  showed up with no tasks written, dash = missed, dotted outline = closed, the
  `closedSpans` days, which count for nobody in the score either), goals and
  don'ts (yours, then each member's), and Leave through an `ActionSheet`
  (`leaveSentence`: alone it ends; the creator with others is told who
  becomes the creator; anyone else that a new invite link brings them back
  with everything). Beside Rename the creator of a running season has "Edit dates", a
  "Dates and deadlines" sheet that calls `updateSpan` (the client checks
  format and order with `seasonDatesError`/`seasonDeadlinesError`; whether
  today or a recorded day blocks it is the server's sentence). Under your
  row, while the season runs, "Today's commitments" lists your active goals
  (✓ kept) and don'ts (✕ broke) as `aria-pressed` toggles, each tap sending
  the full set of one kind through `markDay`; goal ids come from
  `memberView.goalItems` (`goalItemsOf`), never from the plain `goals`
  texts. Each `MemberRow` adds "Kept 2 of 3 goals" (`keptLine`) and "64% of
  planned time" beside a `role="meter"` drawn as eight blocks in the done colour (`dayCompletionPercent` over the
  summary's `plannedMinutes`/`doneMinutes`, private tasks included as
  minutes, never titles), and head to head adds "Planned time done", the
  season's minutes done over minutes planned (`seasonCompletion`), not an
  average of daily percentages. An ended season is read-only with its sentence under the header;
  its creator has "Reopen challenge" beside "Delete challenge", a `ReopenSheet`
  that reopens with one verb while the end date is ahead for everyone, and
  otherwise asks for a new end date (min the latest member's today, max 366
  days from yours) with the verb disabled until one is set; refusals are the
  server's sentence; success needs no reload, the subscription flips every
  member's dashboard. Anyone else reads "The creator can reopen it." An
  unknown id says "Not one of your challenges". From `lg`, the season and the
  commitments are a right rail. Design rules: `scout-design-review.md` in
  `docs/00-orchestration/runs/2026-11-02-duration-dnd-multichallenge-design/`.
- `/challenge/join?invite=TOKEN` (`?invite=`, not `?code=`, which Convex Auth
  intercepts; the token survives sign-up in sessionStorage). Being in other
  challenges never blocks a join; "Join challenge" opens the new dashboard.
  A full challenge reads "This challenge is full (8 members)."; a former
  member previews as `ok` and joins the same way, getting their row back.
- `/admin/challenges` (`AdminChallengesPage`): read-only table from
  `adminListChallenges`; anyone else sees "Not an admin". The sidebar and
  account menu show the link only when `adminStatus.isAdmin` (`useIsAdmin`).

When a member sets no Top 3, the summary carries their first three visible
tasks with `top3FromTasks`, and `MemberRow` labels them so.

**On Today** `ChallengeTodayBlock` sits under the header: one compact row per
running challenge (name, your partner's mark or in a group "3 of 5 others
locked in", what you owe), one "Lock in
today's plan" above the rows while any is unlocked (it calls `lockInPlan`
without an id, so it locks them all; disabled while today has no task), a
quiet per-row Check in, shown once the day is locked, that opens that
challenge's `CheckinSheet`, and the warning sentence on a warned row. The
`DayHeader` pill reads "Day 22/92 · 70 left" with one running challenge and
"2 challenges" with more (`challengePillLabel`). The block has no
commitment toggles (Today stays lean); its `CheckinSheet` asks "Which goals
did you keep today?" above the don'ts, seeded from the day's `goalsKept`, so
a check-in never undoes what the dashboard marked. "Hide from challenge" is in the
task menu. Review shows each running challenge's week as one row of marks
per member, you first.
The phone tab bar has a fifth tab, **Challenges**, lit on every `/challenge*`
route and on the admin list. Guests cannot take part.

**Sheets.** Every challenge sheet and `ScheduleSheet` render through
`src/components/ui/Sheet.tsx`: portalled, `#root` made `inert` while open,
focus moved in and trapped, Escape and scrim close, drag the header down to
dismiss on touch, a quiet Cancel plus one verb. `ActionSheet` (same file) is
the destructive-choice form and replaces `window.confirm`. Quiet actions are
`ui/TextButton` (always 44px); errors are `ui/Notices` `ErrorLine` (the
`share.error` token plus an icon). On the challenge screens cyan is only the
one primary button; "done" is `share.done` with a ✓ or a filled shape.

**Tests:** `npm test` covers `src/domain/challenge.test.ts`,
`src/domain/challengeList.test.ts` and `src/domain/challengeGroup.test.ts`;
`e2e/challenge-guest.spec.ts` covers every challenge route as a guest and
the shared sheet's focus trap; `e2e/challenge-group.spec.ts` renders the
dashboard from a fixture (`e2e/harness/challenge-group.html`, served by the
Vite dev server, no backend) for two, five and eight people and the ended
cases, and checks rows, Nudge, invite, score, grid at 320px, leave copy and
the reopen sheet (writes are not exercised);
`npm run test:convex` covers `convex/challenges.test.ts`,
`convex/challengesMulti.test.ts` (many challenges, privacy, admin),
`convex/challengeInactivity.test.ts` and `convex/reminders.test.ts` (mocked
nodemailer), `convex/challengeGroups.test.ts` (eight seats, `others`, the live
two-person client's calls, privacy with four, per-target nudges, leaving and
returning, hand-over, a dropped member, the check-in reminder's deadline),
`convex/challengeReopen.test.ts`, and the reminder, inactivity and group rules
(`convex/_shared/*.test.ts`). A
two-account flow cannot run in e2e (guest-only seeding).

### Voice journal

A private journal: tap, talk, stop, and the words are saved as text. It is
open only to the accounts in `JOURNAL_EMAILS` (the owner, for now), and every
entry is readable, editable and deletable only by the account that made it.
Nothing from it reaches `plannerDays`, `challengeDays`, `userSettings`, a
partner or an admin read. Design record:
`docs/features/2026-12-05-voice-journal.md`.

**The path of a recording.** The client uploads the audio to Convex storage
(`generateUploadUrl`), then calls `createVoiceEntry({ clientId, storageId,
durationSec, mode, date, recordedAt, cutShort? })`. That mutation checks the
file (`_storage` row; type `audio/*`; at most `UPLOAD_CEILING_BYTES` = 25 MB;
not already another entry's audio) and either inserts the entry as
`transcribing`, reserves its seconds and schedules
`internal.journalTranscribe.run`, or inserts it `held`. The Node action base64s
the file and posts it to Cloudflare Workers AI
(`@cf/openai/whisper-large-v3-turbo`); `journalInternal.saveTranscript` stores
the text, sets `ready`, corrects the allowance to the reported length and
deletes the audio in the same transaction. The client reads everything through
`list`, so the text appears by itself.

**Rules.**
- **Idempotent on `clientId`.** A re-send returns the first entry and deletes
  the duplicate upload, unless that file is some entry's audio.
- **The daily allowance** is `DAILY_ALLOWANCE_SEC` = 1,800 s of audio per
  account per UTC day (`journalUsage`). The device's claimed length, clamped to
  1 to 600 s and never less than the file's size at `FLOOR_BYTES_PER_SEC` =
  16,000 B/s (128 kbps, above any real recording's rate; `reservedSeconds`),
  is reserved when the entry is made, and again on a retry, and corrected to
  the length the transcriber reports, so a false claim cannot stretch it. Once
  the day's usage has reached the allowance a new recording is `held`
  (`heldReason: "allowance"`); over `TRANSCRIBE_MAX_BYTES` = 8 MB (provisional
  until a real iPhone file is measured) it is held as `tooLarge`. At most
  `MAX_TRANSCRIBING_ENTRIES` = 5 of one account's entries are `transcribing`
  at once; a new upload or a "Try again" past that is held as `allowance`
  too. Nothing is sent for a held
  entry and its audio is kept. At most `MAX_HELD_ENTRIES` = 20 held entries;
  the 21st is refused. Typed entries use no allowance. Deleting an entry does
  not give its seconds back.
- **Failure.** A failed call (missing env var, non-200, `success: false`, a
  thrown fetch, a 120 s timeout) goes to `markFailed`: up to `MAX_ATTEMPTS` = 3
  tries, 30 s and then 2 min apart, then `failed`. The audio is kept.
- **Try again** (`retryTranscription`) takes a `failed` entry, a `held` one,
  or one `transcribing` for longer than `STALE_TRANSCRIBING_MS` = 10 min. It
  starts a fresh run of three tries. The entry remembers the UTC day its
  seconds were reserved under (`usageDay`, `usageSec`): a retry on that same
  day reserves nothing again; a retry on a later day reserves them under the
  new day (yesterday's count is not refunded). A held entry still past the
  allowance, or still too large, stays held. One entry is sent at most
  `MAX_MANUAL_RETRIES_PER_DAY` = 3 times per UTC day this way
  (`manualRetryDay`, `manualRetries`); the fourth is refused with "This entry
  can't be transcribed again yet". A retry that ends held does not count. An
  entry whose audio file is gone cannot be retried, but can still be edited
  and deleted.
- **Text.** An empty transcript is saved as "Nothing was heard in this
  recording."; a longer one is cut at `MAX_TEXT_CHARS` = 50,000. `updateText`
  takes 1 to 50,000 characters after trimming, on a `ready`, `failed` or `held`
  entry, never a `transcribing` one (the transcript would overwrite it).
- **Logs** carry the entry id and an HTTP status at most: never the text, the
  audio, the provider's response body or an env value.
- **Refusals** carry a code: `journal` may succeed later, `journalPermanent`
  never will for that upload. Most are thrown as `ConvexError({ code, message
  })`: "The journal isn't open for this account yet", "Not one of your
  entries", "This entry can't be transcribed again yet", and the field
  sentences. The five about the file are **returned** by `createVoiceEntry`
  as `{ refused: true, code, message }`, because a mutation that throws
  commits nothing, so a delete before the throw would be rolled back with it:
  a missing file and a non-audio file ("That file isn't an audio recording"),
  a file over 25 MB ("That recording is too large to keep"), the 21st held
  entry ("Too many recordings are waiting. Delete one or wait until
  tomorrow.", code `journal`), all with the upload deleted; and "That
  recording belongs to another entry", where the file is kept because it is
  that entry's audio. Uploads never attached to an entry (the app died
  between the upload and the call) are not swept yet.

**Tables.** `journalEntries` (`userId`, `clientId`, `date` (local day),
`recordedAt`, `mode` (`capture | slipped | work | goodThings | weekly`),
`source` (`voice | typed`), `status` (`transcribing | ready | failed | held`),
`heldReason?`, `text`, `durationSec?`, `audioId?`, `attempts`, `cutShort?`,
`updatedAt`, `usageDay?`, `usageSec?`; indexes `by_user_and_recordedAt`,
`by_user_and_clientId`, `by_audioId`, `by_user_and_status` for the held
count) and `journalUsage` (`userId`, `day` (UTC), `seconds`; index
`by_user_and_day`).

**Functions.** Public, in `convex/journal.ts`: `access` (never throws;
`{ allowed, secondsLeftToday }`), `list` (paginated, newest first, at most 50
a page, each row an `EntryView`: never `userId`, `audioId` or `attempts`),
`generateUploadUrl`, `createVoiceEntry`, `createTypedEntry`, `updateText`,
`remove` (the entry and its audio) and `retryTranscription`. Each but `access`
runs `requireJournalUser` first. Internal: `journalInternal.forTranscription`,
`saveTranscript`, `markFailed` and `journalTranscribe.run`. The limits and
pure rules live in `convex/_shared/journalRules.ts` (no Convex imports, so the
client imports the same numbers).

**Env** (Convex dashboard, per deployment): `JOURNAL_EMAILS`,
`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`. Unsetting `JOURNAL_EMAILS`
switches the journal off at once, without a deploy.

**Tests.** `npm run test:convex` runs `convex/journal.test.ts` (every
refusal per caller, two users, the upload checks, the allowance and its
correction, retries and the stale case against a mocked `fetch`, `EntryView`'s
exact keys, and that admin and challenge reads carry no journal text) and
`convex/_shared/journalRules.test.ts` and `journalAccess.test.ts`.

### Responsive foundations

Mobile-first, and "mobile" means the whole spread — 280px Fold cover screens up
to 1920px, phones held sideways, and notched devices. Four rules, each with a
gate in `e2e/mobile-responsive.spec.ts`:

1. **`viewport-fit=cover` and safe-area insets are a pair.** `index.html` opts
   into the display cutout; without that meta every `env(safe-area-inset-*)`
   silently resolves to 0 and the padding below does nothing. Bottom-fixed
   chrome uses `.pb-safe-nav` (`max(0.5rem, inset)`) so it keeps its ordinary
   padding on flat screens and only grows to clear a home indicator. Fixed
   elements cannot inherit the shell's `px-safe`, so `MobileTabBar` sets its own
   left/right insets inline for landscape notches. Sheets are `z-[80]`, toasts
   dock at `z-70` via `.toast-dock`, the tab bar is `z-[60]`. On a coarse
   pointer every `input`, `select` and `textarea` is 16px (iOS zoom) and at
   least 44px tall (`src/index.css`), and the task rows switch to the phone
   anatomy (handle, checkbox, title, one chip, ⋮ → `TaskActionSheet`) via
   `useCoarsePointer()`; the gates live in `e2e/mobile-today.spec.ts` and
   `e2e/mobile-panels.spec.ts`, with shared fixtures in `e2e/helpers/mobile.ts`.
   Every row shows one `DragHandle` ("Drag to move <title>") at every width,
   first in the row at its left edge, before the checkbox, on a phone as on a
   desktop (`e2e/drag-handle-left.spec.ts`); a phone row that cannot be dragged
   holds the handle's place (`PhoneHandleSpacer`), so titles stay in one column.
   A task moves four ways: a finger on the handle lifts the row at once, or
   presses and holds anywhere else on it for 300 ms, and drags it between rows
   of any group (`useTouchReorder`; a swipe on the body without the hold
   still scrolls, and a mouse on a touch device drags by the handle too), the
   ⋮ sheet (phone) and ⋮ menu (desktop) offer "Priority" (Top 3, High,
   Medium, Low; on the phone a row of four 44px `aria-pressed` buttons, on
   the desktop four `menuitemradio`s) and Move up / down, a mouse drags any
   row on a desktop, and Alt+ArrowUp / Alt+ArrowDown on a desktop handle
   moves it one step within its group with a spoken result ("Moved up. 2 of
   4 in High."). Dragging past a label changes the priority: a drop between
   rows takes the group it lands in, and a group's label (`groupLabelData`,
   a `data-reorder-empty` target) is a drop target for a mouse and a finger,
   landing at the top of that group, empty or not; the drop line then reads
   "Drop to make it Medium". Priority moves a task to the top of the chosen
   group, or into the Top 3 at the third seat, which pushes the old third to
   the top of High (the sheet says so first: `Top 3 moves “…” down to the top
   of High.`). Nothing is ever refused for a full Top 3. Subtasks never leave
   their parent by drag: a drop anywhere but among their siblings is refused
   with a toast pointing to "Move to another parent";
   `e2e/priority-list.spec.ts`, `e2e/touch-reorder.spec.ts` and
   `e2e/drag-handle.spec.ts` pin all of it. The fill (offered while today's
   list is empty, no task in any of its four groups) copies a source day's
   Top 3 into today's Top 3, any left over to High, and its other groups as
   they were, all unticked, with their lengths but no scheduled time and no
   logged minutes, then applies the Top 3 rule
   (`e2e/fill-from-yesterday.spec.ts`).
   Which day is `pickFillSources` in `src/domain/fillSource.ts`: the same
   weekday last week first ("Fill from last
   Monday"), then yesterday, both offered when both have something; when
   neither does, the most recent earlier day that does ("Fill from Sat 28
   Nov"). A day with nothing new is never offered (`e2e/fill-source.spec.ts`).
   Every way of adding a task has a visible button: the list's `AddTaskInput`
   has an Add button beside the field (return was once the only way in), and
   "Add task above / below" and "Add subtask" ask for the title in
   `TaskTitleSheet`. Never `window.prompt`: on a phone it can be suppressed,
   which reads as Cancel (`e2e/add-task-cancel.spec.ts`).
2. **`dvh`, never `vh`.** `100vh` on a phone includes the URL bar that is about
   to collapse, so the bottom of a `h-screen` layout is cut off. `#root` sets
   `100vh` then `100dvh` (older browsers keep the first).
3. **44px touch targets** (WCAG 2.5.8 / Apple HIG). Use `.touch-target` when a
   control should always be thumb-sized, and `.touch-target-coarse` — gated on
   `(pointer: coarse)` — for dense rows that should stay compact under a mouse.
   Two exceptions are deliberate and skipped by the gate: buttons inline in a
   sentence, and the 31-column month grid (44px cells would be a 1364px row, so
   it lives in a horizontal scroller and its cells lift 24px → 32px on touch).
4. **Landscape phones are short, not narrow.** The `short:` breakpoint
   (`max-height: 500px`) trims vertical chrome; `touch:` targets coarse pointers.
   Fixed chrome must stay under 30% of a 390px-tall screen.
   Today's `DayHeader` is pinned while the day scrolls (`.sticky-day-header`
   in `src/index.css`, sticky in the window on a phone and in `<main>` from
   `md` up, z-30, under the tab bar, toasts and sheets); `useStuck` adds the
   hairline and the notch fill only once it is stuck, and on `short:` the gauge
   shares the status line so the header plus the chrome above it stay under
   that 30% (`e2e/sticky-day-header.spec.ts`).

5. **One navigation at a time.** A phone has the five-tab `MobileTabBar`; from
   `md` the `AppSidebar` replaces it, and on a short screen (`short:`, a phone
   held sideways) the sidebar is a 56px icon rail. Below `lg` the sidebar also
   links Focus and Habits (`/?tab=focus`, `/?tab=habits`), because the planner
   has no right rail there. Which item is lit is `activeNavKey` in
   `src/domain/navActive.ts`. Design source: the "Deepblock redesign 2026"
   canvas.

Utilities live in `src/index.css` under `@layer utilities`; breakpoints in
`tailwind.config.js`.

### Routing (`src/App.tsx` + `src/main.tsx`)

`main.tsx` wraps the app in `<BrowserRouter>` + `<AuthProvider>`. `App.tsx` routes:
`/` (the planner — there is no landing page), `/review` (this week's worked
time + habits), `/calendar`, `/calendar/callback`, `/privacy` (needed for the
Google OAuth consent screen), `/restore`, `/challenge`, `/challenge/new`,
`/challenge/join`, `/challenge/:id`, `/admin/challenges` and `/journal` (the
voice journal, lazy-loaded; see "Voice journal").
`/planner`, `/planner/review` and any unknown path redirect, so old bookmarks
still land.

The landing page, travel, finance, sharing, goals/reviews, journal, shutdown
ritual, side quests and onboarding tour were removed in the minimal rewrite.
Their Convex functions are gone too, but their **tables** (`shareTokens`,
`financialSettings`, `travelTrips`) stay in `convex/schema.ts`, and their fields
stay in `AppState`, on purpose: removing a table definition or a field is how
stored data gets dropped, and that only happens after the export in
`docs/DEPLOYMENT.md` ("Shipping the minimal rewrite").

### Key directories

| Path | Purpose |
|------|---------|
| `src/domain/` | Types, date utils, stats, task progress, work safety — no React, pure logic |
| `src/storage/` | All persistence: localStorage gateway, Convex sync, active block mirror |
| `src/contexts/AuthContext.tsx` | Convex auth state, exposed via `useAuth()` |
| `src/components/planner/` | Today: header, the one priority list, schedule sheet; the calendar timeline shown on `/calendar` |
| `src/components/timer/` | Deep work timer, phone Focus panel, desktop Focus mode |
| `src/components/habits/` | Habit checklist, phone Habits panel, habit editor |
| `src/components/challenge/` | Today block, member row, dashboard view, check-in and commitments sheets, season grid, shared chrome |
| `src/components/ui/` | `Sheet` + `ActionSheet`, `TextButton`, `Notices` (error and warning lines), `MaterialIcon` |
| `src/hooks/` | `useTaskHandlers`, `useCalendarDay`, `useWorkLog`, `useChallenges`, `useChallengeSync`, `useIsAdmin`, undo |
| `src/pages/` | Route-level page components |
| `src/services/calendarSyncService.ts` | Client wrappers for the Convex calendar actions |
| `src/services/challengeService.ts` | Client wrappers for the challenge functions, device timezone, Web Share |

### Google Calendar (Convex)

- **Backend:** `convex/calendar.ts` (public actions/queries) + `convex/calendarInternal.ts`
  (internal queries/mutations). Shared Google helpers in `convex/_shared/google.ts`,
  envelope encryption in `convex/_shared/crypto.ts`, the free-slot search and the
  log event id in `convex/_shared/freeSlot.ts` (pure, unit-tested).
- **Public API:** `connectionStatus` (query), `googleOauthStart` / `googleOauthCallback`,
  `listCalendars`, `selectCalendar`, `listEvents`, `scheduleTask`, `unscheduleTask`,
  `logWorkBlock`, `disconnectGoogle`; and in `convex/tasks.ts`, `syncDayTasks` and
  `removeTask` (Google Tasks, see "Today and the calendar").
- **Rules:** `listEvents` is read-only and writes nothing to the planner (the old
  import copied events in as tasks; it is gone). `scheduleTask` places a task in
  the first free gap between now/08:00 and 22:00 using freeBusy on the chosen
  calendar and `primary`, or at an exact `startTime`; a task already linked is
  moved (PATCH), never duplicated. `logWorkBlock` lazily creates the "Deepblock
  log" calendar (`googleCalendarConnections.logCalendarId`), recreates it if the
  user deleted it, and treats 409 as already logged. The calendar defaults to
  `primary` when none is selected.
- **Tables:** `googleCalendarConnections` (encrypted refresh token, granted scopes,
  selected calendar, log calendar, task list), `calendarEventLinks` (task ↔ event
  mapping) and `googleTaskLinks` (task ↔ Google Task, with the last agreed title
  and done state). The client never sees tokens — actions decrypt the refresh
  token and mint short-lived access tokens.
- **Tests:** `npm run test:convex` runs `convex/calendar.test.ts` and
  `convex/tasks.test.ts` against a mocked Google `fetch`.
- **Env vars** (Convex dashboard): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
  `GOOGLE_TOKEN_ENCRYPTION_KEY_B64`. Prod still needs these copied over (DEPLOYMENT.md step 2).
  The Google Cloud project must have the **Google Tasks API** enabled as well as
  the Calendar API, or every task sync fails with a 403.
- **OAuth app status:** while the Google consent screen is in *Testing*, refresh
  tokens expire after 7 days and the calendar silently disconnects weekly.
  Publishing it needs `/privacy`, which describes exactly this data use.

### Streak logic

Streaks require at least one task created **and** at least one task completed on a given day. `activeDays` in `AppState` stores qualifying ISO dates; `src/domain/stats.ts` computes the streak count.

### Deep Work framework (Cal Newport)

Features built around the *Deep Work* philosophy:

1. **Session recording** — `DeepWorkTimer` (first card in the sidebar) calls `onSessionComplete(label, minutes, taskId?)` when the countdown ends. A "Working on" selector attributes the block to one of the day's trackable tasks; the selection locks while a session is running or paused, and the block holds its task from the start (`blockTask`), so paging to another day mid-block keeps it; a task deleted mid-block leaves the session unattributed (`attributedTaskOnDay`). `DayPlanner.handleSessionComplete` appends a `DeepWorkSession` to `DayState.deepWorkSessions`, which is persisted through the normal planner sync (`plannerDays` in Convex; see "Cross-device sync").

2. **Daily total badge** — `DayHeader` receives `deepWorkMinutesToday` (computed by `computeDailyDeepWorkMinutes` in `stats.ts`) and renders a teal pill when > 0.

3. **Task depth classification** — `Task.isShallow?: boolean`. Right-click / ⋮ menu shows "Mark as shallow / Mark as deep work". Shallow tasks show an amber badge. When completed shallow tasks total ≥ 120 min, a warning banner appears above the sections.

4. **Weekly scoreboard** — `/review` (`ReviewPage`) shows this week's worked hours against `deepWorkGoalHoursPerWeek` (editable there) and a row of blocks per day (`BlockStrip`, fills from `domain/blockStrip.ts`; all seven rows share one scale, 30 minutes a block until a day passes 8h). Hand-logged time counts toward the goal like timer time; each row shows it as faded blocks so the two stay distinguishable.

5. **Depth philosophy** — removed from the UI with the time blocks; `AppState.depthPhilosophy` is kept so existing settings are not dropped.

6. **Task progress boxes** — a task with `durationMinutes >= 30` renders a row of
   30-minute boxes (`TaskProgressBoxes`), collapsing to a segmented bar past six.
   `computeTaskProgress` in `src/domain/taskProgress.ts` fills them: solid teal for
   minutes earned from an attributed `DeepWorkSession`, faded teal for
   hand-logged minutes (`computeManualMinutesForTask`), amber for anything
   logged past the estimate. Timer
   minutes always fill from the left, so earned work is one contiguous run and can
   never be confused with self-reported time. Only manual minutes can be undone.
   On a coarse pointer the row is one full-width button under the title
   (`TaskProgressBar`: an 8px bar with a segment per block and a "1h15 / 1h30"
   caption) opening `TaskProgressSheet`, which offers the timer first and
   hand-logging second. While a block runs, the phone Focus screen shows the same row under the countdown with the block in flight already poured in (`liveProgressFills` in `domain/blockStrip.ts`). Rendered by `TaskItem` (via
   `SectionColumn`), in every group of Today's list, the Top 3 included.

7. **Time comes from the calendar** — a task's time is set by scheduling it into
   Google Calendar (`ScheduleChip` → `ScheduleSheet`, see "Today and the
   calendar" above); `Task.scheduledAt` mirrors the event start. On phones the
   duration picker lives in that sheet, so a row stays one line.

   **One ladder, one gauge.** Every length picker (the desktop row's
   `DurationChip` popover, the phone's `ScheduleSheet`) offers
   `durationOptions()` from `src/domain/durations.ts`: 10m, 15m, 20m, then 30m
   to 8h, ascending, with a stored off-list value shown in its place. Every
   root row shows its length without hover: the length, or a dim "Time" when
   unset, on a desktop chip and on the phone's one chip alike. A length is
   typed ("2h 30m", "45", "1:30", read by `parseDurationInput`) or picked
   from the ladder, and one typed at the end of a new task ("Write report
   2h") is split off by `extractTrailingDuration`. The add field has its own
   "Time" chip (the same popover, at every width) to pick a length before the
   task goes in; a typed length wins over it (`newTaskFrom` in
   `src/domain/newTask.ts`), and it resets after each add. With a finger the
   popover raises no keyboard (it drops it and focuses the panel), and it is
   placed inside the visual viewport (`placePopover` in
   `src/domain/popoverPlacement.ts`), so a keyboard never covers it. The day's one completion measure is the gauge in
   `DayHeader` (`role="meter"`), built by `computeDayCompletion` in
   `src/domain/dayCompletion.ts`: planned minutes done of planned minutes, where
   a task with no duration counts as 30m and the line says how many did, and a
   parent earns its minutes pro rata of its subtasks. The Top 3 label's pips
   and each group's "~Xh left" line stay as they are.

8. **Work done away from the screen** — the countdown is mirrored to
   `localStorage` (`src/storage/activeBlock.ts`) on every state change, keyed on
   the absolute instant it lands on. On mount `restoreTimer()` in
   `useDeepWorkTimer` resolves it three ways: still in flight → resumes live;
   paused → comes back paused; ran out while the app was closed → surfaces as
   `pendingAwayBlock`, rendered by `AwayBlockClaim` at the top of the planner.
   Claiming it calls `handleRecordAwaySession`, which writes a real
   `DeepWorkSession` (earned, solid) against the day the block *started* on,
   with its true start/finish instants. Discarding clears the record. Claims
   older than `AWAY_BLOCK_MAX_AGE_MS` (12h) are dropped unasked.

   For work no timer ever saw, `ManualLogPanel` in `TaskProgressSheet` logs a
   whole stretch at once — a block stepper, or a clock range parsed by
   `parseClockRangeMinutes` in `taskProgress.ts`. All of it still writes
   a `DeepWorkSession` marked `source: 'manual'` and fills faded — an entry on
   the day, so it has a place in time, can be taken back on its own, and is
   detached rather than destroyed when the task is deleted. A clock range stores
   the real interval; a count of blocks stores only `loggedAt`, because an
   interval nobody knows is not invented. Manual entries are excluded from
   `computeDailyDeepWorkMinutes` by `source`, which is the only thing standing
   between self-report and the earned total. Undo takes back the last *entry*
   whole (`listManualEntries`), since logging is one gesture and taking it back
   has to be one too. `SessionAttributionPanel` (folded away under the logging
   controls) points a recorded block at a different task or at none, via
   `reattributeSession` in `workSafety.ts` — the minutes, instants and earned
   status are untouched, so only what the work was *for* changes. Done tasks are
   offered as destinations; realising a block belonged to something already
   ticked off is the common case. Completing a trackable task with an
   unlogged remainder raises `CompletionClaimPrompt` (12s, then it expires;
   touching it holds it open, and leaving the day dismisses it). One tick can
   raise several: ticking a parent completes its subtasks, and each trackable
   one is queued behind it, capped at `MAX_COMPLETION_CLAIMS` = 3. It asks in
   blocks, not minutes: `blockAmountOptions` in `taskProgress.ts` turns the
   still-empty blocks into cumulative choices, so eight blocks set aside and two
   actually worked can be said in one tap. It opens on all of them, so the old
   one-tap "log the whole remainder" still costs one tap. The same
   `BlockAmountPicker` is the "In blocks" mode of `ManualLogPanel`, with two
   blocks of headroom past the estimate. The row is never filled
   automatically. On `/review` the hand-logged
   minutes (`computeDailySelfReportedMinutes`) *are* counted toward the weekly
   goal, shown as the faded blocks of each day's row: plenty of real work never
   runs on the timer. Elsewhere (the Today badge, the challenge summary, the
   work log) earned time is still kept separate.

9. **Block length is set from the timer** — the preset chips pick this run's
   length; the line under them (`BlockLengthLine`) shows `Your block: Xm on · Ym
   off` and offers "Make Nm my block" whenever the picked length differs from
   the configured one, calling `handleSetBlockLength` in `DayPlanner`.

   **Leaving Focus only changes the view.** Desktop Focus mode (`FocusMode`)
   has an outlined "Exit focus" button top-left, and Esc does the same; the
   phone's running Focus tab has "Exit focus" top-left, which switches to
   Today. While a block still runs, the sidebar timer offers "Back to focus".
   None of them pauses, stops, banks or discards the block
   (`e2e/focus-exit.spec.ts`).

10. **Completion is offered, never taken** — a block that fills a task's row
    raises a one-tap "Mark done?" (`doneOffer` in `DayPlanner`, the twin of the
    12s `completionClaim`). It is not ticked automatically: the estimate is what
    the work was expected to cost, not a definition of finished, and a box that
    ticks itself removes the act being rewarded. Dopamine tracks reward
    *prediction error*, so a tick you saw coming is not a reward at all.

    The four sounds live in `src/audio/chimes.ts` — one shared AudioContext
    (a fresh one per chime leaks, and browsers cap them, so the sound silently
    dies mid-session) and one ascending motif at four sizes: tick < block <
    task row filled < Top Three cleared. Rising and consonant reads as success;
    falling reads as an error. Only the tick is detuned, and only its *timbre* —
    randomising whether a reward fires is the slot-machine mechanic and has no
    place in a tool someone depends on. Muting is per-device (localStorage,
    deliberately outside the synced `AppState`).

Both `depthPhilosophy` and `deepWorkGoalHoursPerWeek` are global settings synced via `user_settings` JSONB — no migration required. `manualLoggedMinutes`, `taskId`, `source` and `loggedAt` are additive optional fields on existing JSON payloads (`plannerDays` stores tasks and sessions as `v.any()`) — no migration and no backend deploy.

### Atomic Habits features

- **Identity statement** — `AppState.identityStatement` (string), synced via `user_settings` JSONB. Editable inline in `HabitChecklist` (click-to-edit pattern with `editingIdentity` local state).
- **Habit definitions** — `HabitDefinition[]` with `id`, `label`, and optional `stackAnchor`. A new account starts with none; `habitsFor` (`src/domain/habitDefaults.ts`) returns the saved list, or the legacy `DEFAULT_HABIT_DEFINITIONS` only for someone who ticked those ids without ever saving a list (hiding them would orphan their history), and the editor offers `SUGGESTED_HABITS` as chips. Never read `appState.habitDefinitions ?? DEFAULT_HABIT_DEFINITIONS` directly. CRUD via `HabitEditorModal` — add/delete/reorder (▲▼ buttons) + anchor field. Saved to `AppState.habitDefinitions` and synced via `user_settings`.
- **Habit checklist** (`src/components/habits/HabitChecklist.tsx`) — sidebar card: identity statement (click-to-edit), habit rows with toggle button, 🔥 streak badge, amber ⚠ at-risk highlight. `collapsed` local state; `doneCount/totalCount` in header.
- **Never-miss-twice logic** — `getAtRiskHabitIds(days, habitIds, today)` in `stats.ts`: a habit is at-risk when `days[yesterday].habitCompletions[id] !== true` AND `days[dayBeforeYesterday].habitCompletions[id] === true`. Displayed as amber border + ⚠ icon; tooltip: "You missed yesterday — don't miss twice".
- **Per-habit streaks** — `computePerHabitStreaks(days, habitIds, untilDate)` in `stats.ts`: walks backwards up to 365 days counting consecutive completed days.
- **Habit completions** — `DayState.habitCompletions: Record<string, boolean>`. Toggled via `handleToggleHabit` in `DayPlanner`, persisted via the normal planner day upsert path.
- **Week of habits** — `/review` shows the last seven days of each habit as block marks (`computeHabitWeek` in `habitWeek.ts`); the monthly grid was removed. On a phone the Habits tab (`MobileHabitsPanel`) shows the same seven days as block marks under each habit, with one line beside them (`habitNote`: "Missed yesterday. Do not miss twice." until today is ticked, else the run, else the anchor), and each row is one button that toggles it.
- **Habit editor modal** (`src/components/habits/HabitEditorModal.tsx`) — opened via `setEditHabitsOpen(true)` in DayPlanner. Works on a local `draft` copy of `HabitDefinition[]`; saves on "Save" click only.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
