# A full day is showing up with tasks; the check-in is optional

Date: 2026-11-29 · Tier: Feature · Branch: `feat/full-day-needs-tasks` (cut from PR #41's branch; not committed yet) · Status: verify

## 1. Brief

- **Who and what problem:** Kin and his challenge partners, every day. Today a "full day" needs two
  acts, a lock-in and a check-in, and both can be done with an empty task list. So an empty day can
  score as full, and a day with a real plan scores as half because nobody pressed Check in at night.
- **What they do today:** lock in before the deadline, check in before midnight, get chased by
  email for both.
- **What changes for them:** writing at least one task and locking in is the whole day. The
  check-in stays as an optional evening look at goals and don'ts. Nothing can be locked in or
  checked in on a day with no tasks. The whole season, past days included, is re-scored by the
  same rule.
- **Business rule, in plain words:** a day counts when the member showed up (locked in, or checked
  in) and the day holds at least one task. Finishing the tasks is not required. Private tasks
  count. A day with a lock-in or check-in but no task written does not count.
- **Out of scope:** usage counting (own proposal, later); group changes beyond what PR #41 holds;
  any change to stored `challengeDays` rows; the planner itself.
- **Who must not be able to do this:** a signed-out caller, a non-member, and a member of an ended
  challenge cannot lock in, check in or nudge (unchanged). A member cannot lock in or check in with
  an empty day. A member cannot nudge a partner who has already shown up today.

### Acceptance criteria

- [ ] AC1: A day with a lock-in and at least one task counts as a full day in head to head, the
  run, the season grid and Review, with no check-in.
- [ ] AC2: A day with only a check-in and at least one task counts as a full day.
- [ ] AC3: A day with a lock-in, a check-in or both, and no task, does not count, on every past day
  of the season as well. It is drawn as its own state ("no tasks written"), not as missed.
- [ ] AC4: `lockInPlan` with a summary holding no task is refused with "Add at least one task
  before you lock in" and writes no stamp. The Lock in button is disabled with that hint while the
  list is empty.
- [ ] AC5: `checkIn` with a summary holding no task is refused with "Add at least one task before
  you check in" and writes no stamp. The Check in control is disabled with that hint.
- [ ] AC6: After a lock-in the day reads "Done for today"; nothing says a check-in is owed. Check
  in stays available as a quiet action labelled optional.
- [ ] AC7: The sweep sends no check-in reminder email. Plan reminders are unchanged, and stop once
  the member has locked in or checked in.
- [ ] AC8: Nudge is offered and accepted only while the partner has neither locked in nor checked
  in today, at any hour; otherwise the refusal is "They have already shown up today".
- [ ] AC9: The inactivity rule keeps reading raw stamps: no challenge is warned or closed because
  of a past empty day. From this release an empty day cannot produce a stamp (AC4, AC5).
- [ ] AC10: No `challengeDays` row is changed or deleted by the release; the re-scoring is a read
  rule.
- [ ] AC11: Signed out, a non-member and an ended challenge are still refused on `lockInPlan`,
  `checkIn` and `nudgePartner`.
- [ ] AC12: The sentence under head to head reads "A full day is a locked plan with at least one
  task. The check-in is optional."

### Decisions the human made

| Question | Answer | Date |
|---|---|---|
| "Any task was not done" means | No task was written. Finishing is not required | 2026-11-29 |
| Where to build | Fix and land PR #41 first, then build on it | 2026-11-29 |
| What chases the check-in | Nothing: no reminder emails, no "owe", nudge only for showing up | 2026-11-29 |
| Inactivity | New rule from the release only; past days keep their activity | 2026-11-29 |
| Past day with tasks and a check-in but no lock-in | Counts as a full day; one rule for past and future | 2026-11-29 |
| What the check-in asks | Challenge goals and don'ts, as today | 2026-11-29 |
| Usage data | Own counter, as a separate feature later, built only on a yes | 2026-11-29 |

### Assumptions (A1 to A5 approved with the design, 2026-11-29)

- A1. "Has a task" is read from the day's published summary: `top3.length + tasksTotal +
  privateCount ≥ 1`. It is the latest summary, so deleting every task after locking in un-counts
  the day until a task is back. Subtasks alone do not count (a subtask always has a parent).
- A2. A lock-in after the plan deadline still counts, as it does today.
- A3. The check-in deadline stays stored and editable but is no longer shown in the header or the
  countdown, because nothing is due at it. The check-in can still be made for today or yesterday.
- A4. Grid shapes: filled = full day; ring = showed up, no tasks written; dash = missed. Whether a
  check-in was made is said in the cell's label, not by a shape.
- A5. The joint run (`jointStreak`) and "both locked" counts follow the same rule.

## 2. Design

- **Stack and fit:** no new dependency, table or field. One new pure module shared by both sides,
  `convex/_shared/challengeDayRule.ts` (`summaryTaskCount`, `dayCounts`), imported by the server
  and by `src/domain/challenge.ts`, the way `challengeNudges.ts` already is. Every "what does this
  day owe or score" helper is pointed at it: `dayCellState`, `memberSeason`, `jointStreak`,
  `bothLockedDays` (`src/domain/challenge.ts`); `dayStage`, `stateMark`, `owedAct`, `owedLabel`,
  `DAY_STATE_LABEL` (`challengeList.ts`); `countdownState`, `countdownLine`
  (`challengeCountdown.ts`); the group helpers PR #41 adds (`challengeGroup.ts`);
  `reminderDecision` (`_shared/challengeReminders.ts`); `partnerOwesToday` and the nudge copy
  (`_shared/challengeNudges.ts`, `nudgePartner`). UI: `ChallengeDetail`, `ChallengeTodayBlock`,
  `MemberRow`, `CheckinSheet`, `SeasonGrid`, `ChallengeReviewSection`, `ChallengeListPage`.
- **Docs read:** `convex/_generated/ai/guidelines.md` (to be re-read at build); Convex 1.38 as
  installed.
- **Data:** none. `challengeDays` rows are read differently, never rewritten. Rows from before
  7 Nov 2026 lack `summary.tasks` but carry `top3`, `tasksTotal` and `privateCount`, which is all
  the rule reads. A row made by `markDay` has an empty summary and no stamps, so it scores as
  missed, as today.
- **Flow:** Today or the dashboard builds the summary (`buildChallengeSummary`) → Lock in is
  enabled only when it holds a task → `lockInPlan` checks the same count on the server, stamps
  `planSetAt` → every view derives "full" from stamp plus count. The 15-minute sweep asks
  `reminderDecision`, which now only ever answers "plan".
- **Failure:** an old client (before this release) pressing Lock in on an empty list gets the
  server's sentence through the existing `challengeErrorMessage`. While hydrating, the summary is
  null and the buttons stay disabled, as today. A summary that predates the fields scores from the
  three counts it always had.
- **Security:** block 2a below.
- **Risks and rollback:**
  - A past empty day drops out of the score and the run for both members. Intended; said in the
    release note to the partner.
  - Two-sided deploy. Order: backend first (`npx convex deploy`), then merge to `main`. In the gap
    the old client still shows "you owe a check-in" but gets no email for it. Harmless.
  - Rollback: revert the merge commit on `main` (client), and redeploy the previous backend commit
    with `npx convex deploy` from it. No data to undo, because none is written differently, except
    that check-in reminders not sent during the window are not sent later.
- **ADRs written:** none; the rule is recorded in `CLAUDE.md` ("Accountability challenge") in the
  same change.

Design approved by the human on: 2026-11-29 ("Approved as written")

## 2a. Security (`/secure`)

Tier: Feature · Checked on: 2026-11-29 (plan) · Diff: not yet · Status: designed

### Flags raised

| Flag | Where in the change | Check ids required |
|---|---|---|
| 2. Changed function | `lockInPlan`, `checkIn`, `nudgePartner` (new refusals); `claimDueReminders` via `reminderDecision` | D4, D5, AC1, AC2, AC4, AC9, AC11, AC13, IN1, IN4, IN5, IN7, MO10, DB11, DB15, DB16, DB20, LG2 |
| 4. Read or changed by record id | the same three take a `challengeId` | D4, AC2, AC3, AC4, AC5, AC6, AC12, AC13, IN7 |
| 9. Email send | reminder sweep and nudge (fewer sends, same path) | D2, D6, SE5, MO10 to MO13, MO18 to MO23 |

No new table, endpoint, page, secret, dependency or CI change. WB10 to WB12 (row 2) do not apply:
no browser-facing auth flow changes.

### Access control matrix rows added or changed

The project has no "Security" section yet; these are the rows this change touches (scoped init).
The whole matrix is proposed in `docs/SECURITY_BASELINE.md`.

| Role | Resource.action | Before | After | Human's decision |
|---|---|---|---|---|
| Signed out | challengeDays.lockIn / checkIn / nudge | deny | deny | unchanged |
| Signed-in, not a member | same | deny | deny | unchanged |
| Member, challenge ended | same | deny | deny | unchanged |
| Member, own day, no task | lockIn / checkIn | allow | **deny** | 2026-11-29 |
| Member, own day, has a task | lockIn / checkIn | allow | allow | unchanged |
| Member | nudge a partner who showed up today | allow in the evening until check-in | **deny** | 2026-11-29 |
| Member | read partner's day | summary only | summary only | unchanged |

Matrix in the project `CLAUDE.md` updated: with the change.

### Abuse cases and controls

| Flag | Abuse case | Control | Enforced where |
|---|---|---|---|
| 2 | A member calls `lockInPlan` directly with a made-up summary to score a day they did not plan | None possible: the summary is built on the member's device by design (the planner stays private). The partner sees the task titles, which is the check. Recorded as an accepted property, not a finding of this change | `summaryValidator`; shown in `MemberRow` |
| 2 | A member sends an empty summary to stamp the day anyway | Server counts tasks in the summary and refuses | `lockInPlan`, `checkIn` |
| 4 | User A sends user B's `challengeId` | `requireMember` derives the caller from the session and checks membership | `convex/challenges.ts` |
| 9 | A member nudges repeatedly to flood a partner's inbox | 3 a day, an hour apart, and now only until the partner shows up | `nudgePartner`, `challengeNudges.ts` |

### Refusal tests

| Matrix cell | Caller | Expected | Test | Result |
|---|---|---|---|---|
| lockIn | signed out | "Not authenticated" | `convex/challengeFullDay.test.ts` | |
| lockIn / checkIn | member of another challenge, B's id | "You are not in this challenge", no row written | same | |
| lockIn / checkIn | member, ended challenge | "This challenge has ended" | same | |
| lockIn | member, empty summary | refused, no `planSetAt`, no `lastActedAt` change | same | |
| checkIn | member, empty summary | refused, no `checkinAt` | same | |
| nudge | member, partner already locked in, evening | "They have already shown up today", no email scheduled | same | |
| nudge | member, 4th of the day | refused, no email | existing `challengeNudges.test.ts` | |

## 3. Test plan

| # | Criterion | Unit | Integration (convex-test) | End-to-end | Access |
|---|---|---|---|---|---|
| AC1 | lock-in + task = full | `challengeDayRule.test.ts`, `challenge.test.ts` (`dayCellState`, `memberSeason`) | history rows scored | guest e2e cannot sign in; signed-in browser pass by hand on dev | |
| AC2 | check-in + task = full | same | | by hand | |
| AC3 | stamps, no task = not full, own state | same; old-row shape (no `tasks` field) | | grid state by hand; `SeasonGrid` label unit | |
| AC4 | lock-in refused when empty | button state helper | `lockInPlan` refusal, nothing written | by hand | yes |
| AC5 | check-in refused when empty | | `checkIn` refusal | by hand | yes |
| AC6 | "Done for today" after lock-in | `owedAct`, `countdownState`, `countdownLine` | | by hand | |
| AC7 | no check-in email | `reminderDecision` at 21:30 to 23:59 returns null | `reminders.test.ts`: sweep at 22:00 sends nothing; plan email still sent at 12:00; none once checked in | | |
| AC8 | nudge only until shown up | `partnerOwesToday`, `nudgeAvailability` | `nudgePartner` refusal and acceptance | | yes |
| AC9 | inactivity on raw stamps | `missedRun` unchanged tests stay green | a past empty stamped day does not warn | | |
| AC10 | no row rewritten | | snapshot of `challengeDays` before and after reads | | |
| AC11 | old refusals hold | | signed out, non-member, ended | `challenge-guest.spec.ts` stays green | yes |
| AC12 | copy | | | by hand; string asserted in a component-free unit where it lives in `challengeList.ts` | |

Performance budgets: none recorded for the project (baseline B5). This change adds no query and
no subscription; "no worse than today" is checked by the build size before and after.

Accessibility: the disabled buttons keep a visible reason (text, not only `disabled`); the new
grid state has a text label; `web-design-guidelines` on the changed UI files.

## 4. Build log

| Step | What | Tests added | Suite green |
|---|---|---|---|
| 1 | Shared rule `convex/_shared/challengeDayRule.ts` | `challengeDayRule.test.ts` (8) | yes |
| 2 | Server: `lockInPlan` and `checkIn` refuse an empty day; `reminderDecision` sends only plan reminders, and none once shown up; `partnerOwesToday` and `nudgePartner` | `convex/challengeFullDay.test.ts` (9), failing first | yes |
| 3 | Client rules: `dayCellState` (`full`, `noTasks`), `memberSeason`, `jointStreak`, `bothLockedDays`, `stateMark`, `owedAct`, `countdownState` (`late` replaces `checkin` and `closed`), `groupCountLabel` | rewritten cases in the four domain test files | yes |
| 4 | Screens: dashboard buttons and header, Today block, member row, season grid marks and key, Review week | none (no component tests in the repo); guest e2e stays green | yes |
| 5 | `CLAUDE.md` | | |

Tests changed because the rule changed, not to reach green: every old test that locked in or
checked in with an empty summary now sends one task (`tasksTotal: 1`), 60 call sites in 11 files;
the tests that asserted a check-in reminder, a check-in countdown or an evening nudge for the
check-in were rewritten to assert the new behaviour.

Design change found while building: before a member has shown up the dashboard offers only Lock
in (the old quiet "Check in" beside it is gone); the optional check-in appears once the day is
locked. The server still accepts a check-in without a lock-in.

## 5. Evidence (2026-11-29, worktree `.claude/worktrees/feat-full-day`, on PR #41's branch)

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint` | clean |
| Typecheck | `npx tsc -b` | clean |
| Unit | `VITE_CONVEX_URL=https://ci-placeholder.invalid npm test` | 30 files, 446 tests passed |
| Integration | `npm run test:convex` | 21 files, 263 tests passed |
| Build | `npx vite build` | built; `index-*.js` 673.26 kB (193.84 kB gzip) |
| End-to-end | `npx playwright test` (guest suite, Chromium) | 221 passed, 2 skipped (the two signed-in calendar tests, by design) |
| Secrets scan | pattern grep on the diff | no match |
| Seven doors on the touched files | read | D4, D5: the three changed mutations still go through `requireUser` / `requireMember` before the new check (refusal tests above); no new endpoint, secret, table or client-only control; the new refusals are `ConvexError` sentences |

Not run, and why:
- Signed-in browser pass (every criterion on a real challenge, a phone width): needs this backend
  on the dev deployment, which is the owner's yes. AC1 to AC8 and AC12 are proven by unit and
  integration tests only until then.
- The three design skills (`apple-design`, `frontend-design`, `web-design-guidelines`) on the
  changed screens: to run with that browser pass, since they need the screens.
- `/code-review` and `/security-review`: to run on the pull request once the branch is committed.
- Performance: no budget exists (baseline B5); bundle size before the change not measured on this
  base.

Security findings of this change: none.

## 6. Pipeline

- PR #41 makes CI run unit, Convex and e2e tests; this change relies on that.

## 7. Release

- Human approval to release:

## 8. After release

## Done

- [ ] Every acceptance criterion has a passing test and was seen working in a browser
- [ ] All test layers ran, results above
- [ ] Pipeline runs the same checks and is green
- [ ] Reviewed by a second reader
- [ ] Rollback written
- [ ] Docs updated
- [ ] Human approved design and release
- [ ] `/secure` check ran with evidence, live checks ran after release; no Critical or High open unless accepted in words
