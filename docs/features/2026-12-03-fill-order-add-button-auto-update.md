# Fill from the same weekday first, a visible Add button, and releases that arrive on their own

Date: 2026-12-03 · Tier: Feature (client only) · Branch: `feat/fill-from-and-auto-update` (from
`main` at `b7bca89`) · Status: verify, waiting for the owner's yes to commit and release

## 1. Brief

A challenge partner on an iPhone reported, after the 30 Nov release, that he could not add
tasks and that "Fill from yesterday" brought nothing. The owner asked for: the fill to prefer the
same weekday last week, then yesterday, then the last day that had tasks; the cause of the
add-task problem; a sweep for other bugs; and for a release to reach open pages without a hard
refresh.

**What was found (evidence in section 5).**

- Adding a task works in iPhone WebKit as a guest, signed in, in a challenge, and with the
  previous release's client against the current backend. It was not reproduced.
- On the live challenge page the partner's whole day on 3 Dec was one Top 3 entry of test
  letters, locked at 12:39. The Top 3 is the one place with a visible Add button. The list
  field under "Tasks" had no button at all: the keyboard's return key was the only way in.
- The 30 Nov release began refusing a lock-in on a day with no tasks, so a member who used to
  lock in an empty plan now has to add a task first. That is why this surfaced "since the
  update".
- The same release changed "Add task above / below" and "Add subtask": a `window.prompt` that
  returns null now adds nothing. Where a phone suppresses the prompt, those three actions do
  nothing and say nothing.
- The fill already fell back (yesterday, then seven days ago, then the newest day with tasks),
  but yesterday came first, and the last step gave up when the newest day had nothing new.

**Rule.** An empty list is offered a fill from the same weekday last week
and from yesterday, the weekday first; when neither has anything new, from the most recent
earlier day that does. Every way of adding a task has a visible button. An open page moves to a
newer build by itself, never over something the user is typing.

**Found by the scenario sweep and fixed here.** (a) `todayCards` returned my own row without
its summary, so the Challenges list and Review showed my locked, planned day as "no tasks
written" (seen on the live site on 3 Dec for the owner). (b) A change from another device that
arrived inside this device's 3-second echo window was skipped and never looked at again, so a
tick made on the phone right after a task was added on the laptop was lost, and the laptop's
next edit erased it on the server.

**Out of scope.** Any other backend change. A service worker or offline mode. The partner's own
device (not available); see "Open questions".

### Acceptance criteria

- [x] AC1: with tasks on the same weekday last week and yesterday, two buttons show, "Fill from
  last <Weekday>" first and "Fill from yesterday" second.
- [x] AC2: with tasks only yesterday, one button, "Fill from yesterday".
- [x] AC3: with nothing on either, one button naming the most recent earlier day with something
  new ("Fill from Sat 28 Nov"); a newer day with nothing new is skipped.
- [x] AC4: with no earlier day holding anything new, no button.
- [x] AC5: what a fill copies is unchanged (unticked, lengths kept, no times, no logged minutes,
  no session created or moved).
- [x] AC6: the list field shows an Add button, at least 44px, disabled while empty; tapping it
  adds the task; return still adds it; the key is labelled "done".
- [x] AC7: "Add task above", "Add task below" and "Add subtask" open the app's own sheet; no
  browser dialog appears; Cancel, Escape and a blank title add nothing.
- [x] AC8: a page running build A, with build B live, reloads into B when it returns to the
  foreground, in Chromium and in iPhone WebKit.
- [x] AC9: it does not reload while a typed draft is in a form field, and the draft is kept.
- [x] AC10: it reloads at most once per build id, and never when the build is the same.

- [x] AC11: `todayCards` returns my summary; my locked day with a task counts as full.
- [x] AC12: a tick made on a second device within 3 seconds of the first device's write reaches
  the first device.

- [x] AC13: on an empty day in a challenge, "Add a task to today first" is a button that scrolls
  to the add field and focuses it (the field sits below the first screen on an iPhone 13).
- [x] AC14: no automatic reload while a focus block runs or a toast (Undo, a claim offer) is open.

AC12 and the sync change ship as their own pull request (branch `fix/sync-echo-window-recheck`),
so they can be reverted alone. The evidence below was gathered with both changes together.

### Assumptions (not yet confirmed by the owner)

- A1: "the same day last week" means exactly seven days ago. An older same weekday is only
  reached through the fallback.
- A2: when both the weekday and yesterday have something, both are offered rather than one.
- A3: an automatic reload at the moment the page returns to the foreground is acceptable; it is
  never shown as a prompt.

### Open questions for the partner

Which field he typed in; what happened on return (nothing, or the keyboard closed); whether he
opens the app from Safari, the home-screen icon or a link inside another app; his iOS version.

## 2. Design

- **Fill:** `src/domain/fillSource.ts`, pure: `pickFillSources(selectedDay, datesWithTasks,
  hasNew)` returns at most two sources; `fillSourceLabels` builds the button and Undo text.
  `DayPlanner` maps them to buttons. `planCopyFromDay` and `handleCopyFromDay` are untouched.
- **Add button:** `AddTaskInput` gains a submit button, `enterKeyHint="done"`, an `aria-label`.
  The Top 3 field gains the same hint.
- **Title sheet:** `TaskTitleSheet` on the shared `ui/Sheet`. The three handlers in
  `useTaskHandlers` take the title as an argument; `domain/promptTitle.ts` is deleted.
- **Auto-update:** `vite.config.ts` stamps a build id (the Vercel commit plus the build time)
  into the bundle (`__BUILD_ID__`) and into `/version.json`. `src/update/autoUpdate.ts` holds
  the rules as a pure controller; `useAutoUpdate` wires it to visibility, `pageshow`, `online`, a
  5-minute interval, route changes and a quiet-minute timer. No new dependency. Vite 7.3.7.
- **My day on the list:** `myDayView` in `convex/challenges.ts` adds `summary` (my own data, to
  me only). Additive: an old client ignores it, and the new client on the old backend behaves as
  today, so the deploy order is free.
- **Sync:** the apply effect in `usePersistentState` re-runs once the echo window of a skipped
  row has closed (`reapplyTick`); the recency guard still decides whether the row is applied.
- **Failure:** offline, a 404 or a body that is not `{ id }` is "no news". A reload that does
  not bring the new build is not repeated for that id. Storage unavailable: an in-memory flag
  still stops a second reload from the same page.
- **Data:** none. localStorage keys unchanged; one sessionStorage key, `deepblock_update_tried`.
- **Risks and rollback:** a wrong safety rule could reload over a draft (covered by AC9 and unit
  tests) or never reload (first version did exactly that, because the timer's label is never
  empty; fixed and pinned by a test). Rollback: revert the merge commit; the client is one
  Vercel deploy and there is no backend half. A page already on this build reloads itself onto
  the reverted one.
- **Limits:** a page still running the 30 Nov build has no updater, so it needs one last manual
  reload, or the next cold start of the home-screen app. And the previous client keeps running
  until its next check, so the two-sided deploy rule stays: backend first, tolerant of the
  previous client.

## 2a. Security (`/secure`, Patch-level check: no flagged row is touched)

Flags read against the diff: row 2, a changed function (`todayCards` now also returns the
caller's own summary to the caller; the membership check and the partner view are untouched,
and the existing refusal tests for signed-out callers and non-members still pass). No table, route, auth, payment, secret, dependency,
upload or model call changes. Row 13 (rendering user content): the title sheet shows a task
title through React text nodes, never as HTML. Row 18 (release config): `vite.config.ts` now
emits `/version.json`.

| Case | Control |
|---|---|
| `/version.json` exposes a commit id | The repository is public; the id names a public commit. No secret or env value is written. |
| A hostile or broken `/version.json` forces reload loops | Same-origin only; the id must match `^[A-Za-z0-9._-]{1,64}$`; one reload per id per tab. |
| The check leaks identity | `credentials: 'omit'`, no query but a timestamp. |

Findings: none Critical or High. Secrets scan of the diff: none added.

## 3. Test plan

| Layer | What | Where |
|---|---|---|
| Unit | Source order, four-week walk, fallback walk, labels | `src/domain/fillSource.test.ts` (14) |
| Unit | Version parsing, newer-build rule, controller (once, waits, idle, dev, loop guard), drafts | `src/update/autoUpdate.test.ts` (16) |
| End-to-end | AC1 to AC4, AC6 on a phone viewport | `e2e/fill-source.spec.ts` (7) |
| End-to-end | AC5 | `e2e/fill-from-yesterday.spec.ts` (unchanged, 4) |
| End-to-end | AC7; any browser dialog fails the test | `e2e/add-task-cancel.spec.ts` (7, rewritten) |
| End-to-end, two real builds | AC8 to AC10 in Chromium and iPhone WebKit | scripted run, section 5 (not in CI: it needs two production builds and a preview server) |
| Performance | The check is one small uncached GET per foreground and per 5 minutes | no budget exists for this project; not measured |

## 5. Evidence (2026-12-03, worktree `.claude/worktrees/fill-update`)

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint` | clean |
| Typecheck | `npx tsc -b` | clean |
| Unit | `VITE_CONVEX_URL=https://ci-placeholder.invalid npx vitest run` | 32 files, 476 passed |
| Convex | `npm run test:convex` | 23 files, 282 passed (the new `todayCards` test failed before the fix) |
| Build | `npx vite build` | built; `dist/version.json` holds the build id |
| End-to-end | `npx playwright test` | 230 passed on the default port before the last changes; after them 229 passed and 1 failed on a scratch port 5196 (the default port was held by a stale server): `calendar-sync.spec.ts:154`, which asserts the redirect URI `localhost:5173`. To re-run on 5173 once the port is free |
| Empty day in a challenge, iPhone WebKit, branch production build, dev backend with the new `todayCards` | scripted | add field at 695 of 664px: off screen; hint button in view; after a tap the field is in view and focused; one task enables Lock in; the list then reads "You plan locked" and Review "Thu 3: full day" |
| Sync safety, branch production build | sweep script `s11` | two quick adds reach both devices; add then delete stays deleted on both; tick after an edit kept on both and after reload; no duplicates |
| Two-build update, Chromium and iPhone WebKit | scripted: build A served by `vite preview`, build B written over it | same build: no reload; draft typed: no reload, draft kept; draft entered: reloaded into B once, the entered task still there; next foreground: no second reload |
| Two-device tick race, iPhone WebKit, dev backend | sweep script `s10` | before (main production build, re-run): the tick never reached the first device, 3 of 3, and its next edit erased it; after (branch production build): reached it in about 3.0 s, 3 of 3 |
| Reproduction of the report | iPhone WebKit: guest, signed in, in a challenge, previous client on the current backend | adding a task worked in all four |
| Live site, read only, owner's session | `/admin/challenges`, the challenge page | partner's 3 Dec plan: one Top 3 entry, locked 12:39; the owner's own row on the list read "no tasks written" beside a locked plan with six tasks |
| Web Interface Guidelines | `AddTaskInput.tsx`, `TaskTitleSheet.tsx` | no blocking finding; the placeholder without "…" is kept (tests key on it) |

Earlier in the session, while a parallel sweep loaded the machine, two timer specs in
`e2e/away-block-day.spec.ts` and one or two Convex tests failed intermittently; each passed
alone and all pass in the quiet run above. Not run: the `apple-design` and `frontend-design`
passes, a performance measurement, `/code-review`, and anything on a real iPhone.

Other sweep findings, not fixed here: subtasks hidden when their parent moves to the Top 3;
today shown as "missed" in the season grid before the day is over; the disabled Lock in button
still looks active; new accounts start with the author's own habit list; a phone in landscape
shows the sidebar and the tab bar together; the desktop row menu is reachable only by
right-clicking the grip; the schedule sheet has two save buttons.

## 6. Pipeline

CI already runs lint, unit, Convex tests, build and the Playwright suite on pull requests into
`main`; the new specs are picked up by path. The two-build update proof is not in CI (open gap).

## 7. Release

Not released. Commit, push, pull request and merge wait for the owner's yes. The backend half
(`npx convex deploy`, one additive field) waits for its own yes; the order does not matter.

## 8. After release

To do on the live site: `/version.json` answers with the deployed commit; an open tab moves to
the next deploy without a refresh.
