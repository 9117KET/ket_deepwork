# Personal reminders: "plan your day" email at your usual time

Date: 2026-12-19 · Tier: Feature · Branch: `feat/personal-reminders` · Status: verify done, awaiting release (rebased on main `4a29609`, which carries the password fix)

F5 in `docs/00-orchestration/runs/2026-12-07-esdras-feedback/01_PLAN.md`, narrowed by the
owner's answers below.

## 1. Brief

- **Who and what problem:** anyone who plans their day in Deepblock but is not in a running
  challenge. Only challenge members get a "lock in today's plan" email today, so everyone else
  has to remember on their own, and on a busy morning they don't.
- **What they do today:** nothing reminds them. A solo challenge works around it, but that brings
  warnings and being dropped, which a personal habit doesn't need.
- **What changes for them:** they switch on "Daily reminder" once. On a morning when they have not
  planned by the time they usually do, one email arrives: "Plan your day". If they already planned,
  nothing comes.
- **Business rule, in plain words:**
  - On by default for every signed-in user: the row is made, switched on, the first time they
    open the app after this ships (that is when the device's timezone is known). They can switch
    it off any time, and the email says how.
  - Only for people who have opened the app in the last 14 days, so an account nobody uses is
    not emailed forever.
  - The send time is the time they usually plan: the middle (median) of the times they first
    added a task to that day, over their last 14 planned days, plus 30 minutes. With fewer than 3
    such days, it uses a time they pick (default 08:00).
  - At most one email a day, on their own clock, and only within two hours of its send time,
    never before 05:00 or after 21:00. Someone who signs up or switches on in the afternoon gets
    their first email the next morning.
  - No email when today already has a task.
  - No email while they are in a running challenge: the challenge's own plan reminder covers it,
    and nobody gets two emails for one missed plan.
- **Out of scope:** phone push notifications, an evening "check in" email, reminders for
  habits or for single tasks.
- **Added after the review, approved by the owner 2026-12-19 ("Keep it"):** a switch-off link that works without
  signing in (`/reminders/off?token=`, `switchOffByToken`), because reminders are on by default.
  It adds a public unauthenticated mutation and a new route (flags 2 and 3).
- **Who must not be able to do this:** a signed-out caller reads or changes nothing. No one reads
  or changes another person's reminder setting. No client can trigger a send. An email only ever
  goes to the account's own address.

### Acceptance criteria

- [ ] AC1: A signed-in user is switched on the first time they open the app. They find "Daily
      reminder" in the account menu, can switch it off, and the setting survives a reload and
      shows on another device. Switching off is never undone by opening the app again.
- [ ] AC1b: Someone who has not opened the app for 14 days gets no email.
- [ ] AC2: With it on and fewer than 3 planned days recorded, the email is sent at their picked
      time (default 08:00) on their device's timezone, once, when today has no task.
- [ ] AC3: With 3 or more planned days in the last 14, the email is sent at the median first-task
      time plus 30 minutes. The sheet shows "Usually planned by 07:40, reminder at 08:10".
- [ ] AC4: If today has at least one task when the reminder is due, no email is sent.
- [ ] AC5: At most one email per local day, even across many sweeps or two devices.
- [ ] AC6: A member of any running challenge gets no personal reminder.
- [ ] AC7: Switched off, no email is sent from the next sweep on.
- [ ] AC8: A signed-out caller gets "Not authenticated" from every public reminder function, and
      nothing is written.
- [ ] AC9: No public function takes a user id; each acts on the caller only.
- [ ] AC10: The email links to the planner and says how to switch reminders off.

### Decisions the human made

| Question | Answer | Date |
|---|---|---|
| Channel | Email, like challenge reminders | 2026-12-19 |
| When | At each person's usual planning time, learned from recent days | 2026-12-19 |
| Who | On by default, anyone can switch it off (changed from opt-in) | 2026-12-19 |
| Design | Approved, with: 30 minutes after the usual time, one email a day, none while in a challenge | 2026-12-19 |
| Switch-off link without sign-in | Keep it | 2026-12-19 |
| Unverified addresses get default-on email (F3) | Accept for now, revisit before public sign-up | 2026-12-19 |

### Assumptions (not yet confirmed)

- 14 days of history, at least 3 samples, default 08:00.
- Not emailed after 14 days without opening the app (added with the default-on change).

## 2. Design

- **Stack and fit:** reuses the challenge reminder path end to end: the 15-minute cron
  (`convex/crons.ts`), claim-then-send (a row is stamped "sent" in the same transaction that
  decides, then the action sends, so a crash never doubles an email), `convex/email.ts` (Gmail
  SMTP, `EMAIL_DELIVERY=off` on dev), `tzOffsetMs` and `isValidTimezone` from
  `convex/_shared/calendarTime.ts` and `challengeReminders.ts`. UI is one `Sheet`
  (`src/components/ui/Sheet.tsx`) opened from the account menu in `PlannerPage`. No new
  dependency, no new secret.
- **Docs read:** `convex/_generated/ai/guidelines.md` before writing Convex code (crons,
  internal functions, indexes). To do at build.
- **Data:** one new table, `reminderSettings`, one row per user:
  `userId`, `enabled`, `fallbackTime` ("HH:MM"), `timezone` (IANA), `lastSeenAt`,
  `plannedAt: { date, at }[]` (the last 14 first-task stamps, oldest dropped),
  `lastSentDate?`. Index `by_user` and `by_enabled`. Nothing else changes: `plannerDays` and its
  sync path are untouched. Rollback: the table is new; removing the cron and the functions stops
  everything, and the table can stay unused (removing a table definition only after the export,
  per `CLAUDE.md`).
- **Flow:**
  1. Settings: on every app open a signed-in client calls `reminders.touch({ timezone })`, which
     makes the row (enabled) if there is none, and otherwise only refreshes `timezone` and
     `lastSeenAt` (at most once an hour); it never changes `enabled`. The sheet calls
     `reminders.mySettings` (query) and `reminders.update` (`enabled`, `fallbackTime`). All derive
     the user from the identity.
  2. Learning: when the planner shows today and today's task count goes from 0 to 1 or more, the
     client calls `reminders.markPlanned({ date, at })` once per day. It is accepted only for the
     caller's local today or tomorrow, at most once per date, and only while reminders are on.
     This is a small separate call; the day sync is not changed.
  3. Sending: the cron's sweep calls `remindersInternal.claimPersonal`. For each enabled row it
     works out the local date and time, skips a row already sent today, works out the send time
     (`personalSendTime`, pure), and when it is due reads that user's today row in `plannerDays`
     (one indexed read, only at the moment of sending). If the day has a task, or the user has an
     active challenge membership, it records nothing and sends nothing. Otherwise it sets
     `lastSentDate` and returns the email. The action sends it.
- **Failure:** a failed send costs that day's email, never two (claim first). An offline
  `markPlanned` loses one sample only, and the check against `plannerDays` at send time still
  stops a false reminder whenever the day has synced. A day planned on a device that never
  synced by send time can still get one unneeded email; accepted. A bad timezone is refused on
  `update`. Gmail's daily limit (about 500) is far above one email per user per day.
- **Security:**
  - Flags raised and check ids: row 1 (new table: D3, AC13, AC14, DB1 to DB12), row 2 (new
    functions: D4, D5, AC1, AC2, AC4, IN1, IN4, IN5), row 9 (email: D2, MO10 to MO13), row 18
    (backend deploy before client: CD ids).
  - Access matrix rows added (to `CLAUDE.md` › Security):

    | Role | Resource.action | Rule | Enforced by |
    |---|---|---|---|
    | Signed out | every `reminders.*` function | deny, "Not authenticated" | `requireUser` |
    | Signed in | own `reminderSettings` read and write | allow, own only; no user id argument | identity-derived `userId`, `by_user` index |
    | Signed in | another user's setting | deny; no function reaches it | no id argument exists |
    | Any client | `remindersInternal.*`, the send | not callable | registered `internal*` |
    | Cron | send an email | only to the account's own address, at most one per local day | `lastSentDate` set in the claim transaction |

  - Abuse cases and controls: someone tries to spam an address. They can only email themselves,
    once a day. Someone floods `markPlanned`: at most one stamp per date, only today or tomorrow,
    the list capped at 14. Someone sends a huge timezone string or time: validated (`HH:MM`,
    `isValidTimezone`, length capped).
  - Never reaches the client: other users' rows, email addresses, the send log.
- **Risks and rollback:** risk of unwanted email; it's opt-in, once a day, and stops when
  switched off. The way back is removing the cron line (one backend deploy) then the UI. Two-sided
  deploy: backend first (`npx convex deploy`), then merge to `main` for the client.
- **ADRs written:** none; this follows the existing reminder pattern.

Design approved by the human on: 2026-12-19 ("yes approve the design"), with reminders on by default.

## 3. Test plan

| # | Criterion or piece | Unit | Integration (`convex-test`) | End-to-end | Access |
|---|---|---|---|---|---|
| AC1 | settings saved | | update then mySettings | sheet opens from menu (guest sees no item) | |
| AC2 | fallback time | `personalSendTime` with < 3 samples | sweep at 07:59 / 08:00 local | | |
| AC3 | usual time | median, + 30 min, other-zone samples | sweep with 5 stamps | sheet line | |
| AC4 | planned day | | today row with a task, no email | | |
| AC5 | once a day | | two sweeps, one email | | |
| AC6 | challenge member | | active membership, no email | | |
| AC7 | off | | disabled row, no email | | |
| AC8 | signed out | | each public function throws | | yes |
| AC9 | no user id | | | | args inspected; other user's row unchanged |
| AC10 | email text | `personalReminderEmail` | | | |

Performance budgets: none in `CLAUDE.md`. The sweep adds one read per enabled user per sweep,
plus one `plannerDays` read per user per day at send time.

Refusal tests: signed out on each function; a second user's setting untouched by the first
user's calls; `markPlanned` for a date three days away refused; internal functions not on the
public API.

## 4. Build log

| Step | What | Tests added | Suite green |
|---|---|---|---|
| 1 | Pure rules `convex/_shared/personalReminders.ts` | `personalReminders.test.ts` (16) | yes |
| 2 | Table `reminderSettings`, `convex/reminderSettings.ts` (touch, mySettings, update, markPlanned, claimPersonalReminders), sweep step and email in `convex/reminders.ts` | `reminderSettings.test.ts` (12) | yes, 405/405 backend |
| 3 | `usePersonalReminders` in `DayPlanner`, `DailyReminderSheet`, menu item and `/?reminders=open` in `PlannerPage`, `domain/reminderCopy.ts` | `reminderCopy.test.ts` (3), e2e guest test | yes |
| 4 | `CLAUDE.md` (feature paragraph, access matrix), `/privacy` | | yes |

## 5. Evidence

| Check | Command | Result | Run on |
|---|---|---|---|
| Lint | `npx eslint src convex` | clean | 2026-12-19 |
| Typecheck | `npx tsc -b` | clean | 2026-12-19 |
| Unit | `npx vitest run` | 684 passed | 2026-12-19 |
| Backend integration | `npm run test:convex` | 425 passed (after rebase onto the password fix) | 2026-12-19 |
| Build | `npx vite build` | built | 2026-12-19 |
| End-to-end | `npx playwright test` | 310 passed, after the rebase onto the password fix (PR #70) | 2026-12-19 |
| Signed-in browser pass, dev backend | scratch Playwright runs, new accounts | sign-up lands on Today; sheet opens switched on; a time-only edit saves and survives reload; switching off saves; an off setting shows off from its first paint (fixed: it used to flash on while loading); an invalid off link explains itself and links back | 2026-12-19 |
| Browser pass, signed in | scripted Playwright against dev | not run: account creation and sign-in on dev time out (`auth:store` "Function execution timed out (maximum duration: 1s)"). Reproduced with plain `main` (ea4347b) pushed to dev, so not caused by this change. Account creation worked on dev on 18 Dec | 2026-12-19 |
| Browser pass, guest | e2e | no menu item, `/?reminders=open` opens nothing | 2026-12-19 |
| Code review | `/code-review medium`, then a second review (`ecc:code-reviewer`) of the hook rewrite, the token link and the send window | first: 8 findings, 5 fixed, 3 accepted. Second: 8 findings, none high; fixed: reset on sign-out, the two claims isolated in the sweep, pending holds today and tomorrow, Save sends only edited fields (`reminderSavePayload`, 4 tests). Accepted: a stamp from a synced first task carries its arrival time; a 15-minute gap between an unsynced plan and the sweep; the unordered 500-row cap (see F4); a bad timezone retries quietly | 2026-12-19 |
| Security check (`/secure`) | flags 1, 2, 3, 9, 18; seven doors; secrets grep on the diff; bundle grep after `vite build`; `/security-review`; independent review (`ecc:security-reviewer`) | no Critical or High; one Medium (F3) needs the owner's decision; secrets: only a test placeholder; bundle: no secret names, no source maps, no token | 2026-12-19 |
| Design | `web-design-guidelines` (Vercel rules fetched 19 Dec) on both screens; HIG toggle state checked by hand from screenshots; the `apple-design` and `frontend-design` skills were not loaded | fixed: the off switch's track was invisible, the switch ignored reduced motion, the invalid-link page had no way back. Title Case rule not applied: the project writes sentence case | 2026-12-19 |
| Secrets scan | diff grep for keys and tokens | none | 2026-12-19 |
| Dependency audit | no new dependency | n/a | |

Security check, by flag:
- Row 1 (new table): no public read of other rows; one row per user via `by_user`; arrays capped (14 stamps).
- Row 2 (new functions): all four public functions derive the user from the identity and take no
  user id; inputs validated (timezone known and at most 64 chars, `HH:MM`, date limited to the
  caller's today or tomorrow); refusal tests for signed out and the other user's row.
- Row 9 (email): sent only by the internal sweep, only to the account's own address, at most once
  per local day, recorded before sending. Volume: at most one per enabled user per day, against
  Gmail's ~500 a day; `MAX_ENABLED_PER_SWEEP` = 500 bounds one sweep.
- Row 18 (deploy): new table and functions. Backend first (`npx convex deploy`), then merge for
  the client; a client before the backend would call missing functions, which are caught and
  ignored (`usePersonalReminders` swallows errors), so the order matters only for the feature,
  not the planner.

Code review findings:

| Finding | Outcome |
|---|---|
| A stamp could record when the app was opened, not when the day was planned | fixed: only a day seen going from no tasks to a task in this visit is stamped |
| An upcoming challenge silenced the personal email until it started | fixed: a challenge counts only from its start date to its end date |
| A cleared time field blocked switching off | fixed: an invalid time is never sent; a cleared field is ignored |
| One failed `touch` stopped stamps for the session | fixed: `touch` is retried when the app returns to the foreground |
| No way to switch off without signing in | fixed: `/reminders/off?token=` page and `switchOffByToken`; a tap is required, so a mail scanner switches nothing off |
| One sweep reads at most 500 enabled rows, every 15 minutes | accepted for now: a row is about 1 KB with 14 stamps, so 96 sweeps a day read about 3 MB per user per month; 20 users is about 60 MB a month against the 1 GB I/O budget. Dormant rows (unseen 14 days) are still read; switch them off in the sweep, or index on a next-due time, before about 100 users |
| Late enrolment (found by the advisor after the review): a row made or switched on in the afternoon got an email at once | fixed: due only within 2 hours of the send time; send never before 05:00 |
| A failed send uses up the day's email | accepted: the same claim-then-send trade-off as challenge reminders; errors are logged |
| Tasks still waiting to sync are invisible to the claim | accepted: the client stamps the first task as it happens, which the claim reads first; only an offline device can still get one unneeded email |

Security findings:

| id | severity | check | where | what an attacker can do | fix | state |
|---|---|---|---|---|---|---|
| PR-1 | Low | MO10 | `reminderSettings.ts` | a user can switch the email back on for themselves only | none needed | accepted by design |
| F3 | Medium | MO10 | `reminderSettings.ts` `touch` (default on) and `emailOf` | sign up with someone else's address (password sign-up does not verify it) and open the app: that address gets one "Plan your day" email a day from the owner's Gmail for up to 14 days, until the switch-off link is used; spam reports would hurt the Gmail that carries all reminders | send only to verified addresses, or verify email at sign-up; revisit before sign-up opens to the public | accepted by the owner 2026-12-19: "Accept it for now" (invited group, one-tap switch-off, stops after 14 days) |
| F4 | Medium | MO18 | `claimPersonalReminders` `take(500)`, sends one after another | past 500 enabled rows some users are never reached; an 08:00 crowd concentrates sends | page with a cursor or a due-time index, cap sends per sweep; before about 100 users | accepted for now (tens of users) |
| F5 | Low | DB15 | `inRunningChallenge` reads per due user in one transaction | many due users in one sweep could hit a read limit and roll the claim back | chunk about 50 users per call | accepted for now |
| PR-2 | Low | AC4 | `switchOffByToken` | anyone holding a user's email link can switch that user's reminder off (nothing else) | random UUID token, one per user, length-checked, index lookup; acting needs a tap | accepted by design |

Not run, and why: performance (no budget
recorded; the sweep adds one indexed read of enabled rows per 15 minutes and at most one
`plannerDays` read per user per day).


## Done

- [ ] Every acceptance criterion has a passing test and was seen working in a browser
- [ ] All test layers ran, results above
- [ ] Pipeline runs the same checks and is green
- [ ] Reviewed by a second reader
- [ ] Docs updated
- [ ] Human approved design and release
- [ ] `/secure` check ran with evidence, live checks ran after release
