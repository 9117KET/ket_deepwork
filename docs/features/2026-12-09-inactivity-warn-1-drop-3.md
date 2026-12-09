# Inactivity: warn after 1 missed day, drop after 3

Tier: Feature (changes a server rule, adds an optional field to `challengeMembers`, changes email
copy; two-sided deploy, backend first). Plan: L2 in
`docs/00-orchestration/runs/2026-12-07-esdras-feedback/01_PLAN.md`.

## Brief

The first public challenge has eight people. Today a quiet member is warned after three missed
days and the challenge closes (or, with three or more members, the member is dropped) after four.
And only one member can be warned at a time per challenge, so in a group of eight a second quiet
member is never warned while the first warning stands.

Owner's decisions:
- 7 Dec 2026: warn after 1 missed day, drop after 3.
- 9 Dec 2026: in a two-person challenge the quiet member is dropped and the other carries on alone,
  free to invite someone else. The challenge no longer closes.

A missed day is unchanged: a full local day with neither a lock-in nor a check-in.

### Acceptance criteria

1. A member with one missed day (yesterday, on their clock) is warned once. The warning is stored
   on their own member row, so any number of members can be warned at once.
2. A warned member who misses two more days (three in a row) is dropped from any challenge with
   two or more active members. The others carry on, and the creator role is handed over if it was
   theirs. A solo challenge (one active member) closes instead (`endedReason: "inactive"`).
3. A member is never warned or dropped before their plan deadline on their own clock. Before it
   they can still check in for yesterday or lock in today.
4. A member who locked in or checked in today is never warned or dropped for the days before.
   This also fixes a re-warn: today an act clears the warning, and the next sweep warned again.
5. The day someone joins does not count against them, unless they joined before the start.
6. A warned member keeps getting plan and check-in reminders.
7. Warning emails:
   - The quiet member always gets one.
   - In a two-person challenge the partner gets one too.
   - In a group of three or more, the others see the warning in the app only; the email cost
     would otherwise be eight people times every quiet member, every day.
   - Dropped and closed emails go to everyone, as today.
8. Emails and the app give the new numbers in words, and an old challenge closed under the 4-day
   rule is not relabelled.
9. A warning standing on `challenges.warning` at deploy (the old single slot) is moved to the
   member's row with a fresh full two days, never closed on the spot.
10. Refusals are unchanged: the warning never exposes a `userId`, and the partner view names the
    warned member by key and display name only.

## Design

- `convex/_shared/challengeInactivity.ts`: `WARN_AFTER_DAYS = 1`, `CLOSE_AFTER_DAYS = 3`.
  - `inactivityDecision` takes the member's own warning, not the challenge's.
  - The "a full day after the warning" guard stays generic:
    `daysBetween(missedSince, lastDate) >= CLOSE_AFTER_DAYS - 1`.
  - `inactivityFrom` skips the join day as it already skips the reopen day.
  - New pure `inactivityJudgeable({ minutes, planDeadline, actedToday })` gates criteria 3 and 4.
- `challengeMembers.warning?: { missedSince, issuedAt }` (optional, additive).
  - Set and cleared by the sweep.
  - Cleared by `recordAct` and on leave.
  - Cleared for every member on reopen.
  - `challenges.warning` is no longer written. The sweep migrates a legacy one (criterion 9), and
    `recordAct` and leave still clear it.
- `_shared/challengeGroup.ts`:
  - `DROP_MIN_MEMBERS = 2`: a close drops the member.
  - `GROUP_MIN_MEMBERS = 3`: "the group" wording, and whether others get a warning email.
  - `GROUP_DROP_MIN_MEMBERS` is gone.
- `challengeView`:
  - `warning` keeps its shape for old clients. It is the viewer's own warning if any, else the
    first warned active member in join order.
  - New `warnings` lists every warned active member, in the same shape.
  - The detail screen shows each warned row its own sentence.
- Admin list: unchanged shape (the first warning).

### Security

- Flags: data access on an existing table (`challengeMembers`), email (row 9).
- No new endpoint. `warnings` carries `memberKey` (the member row id, already returned) and the
  display name, never a `userId`. The member-row field is read only inside `convex/` and never
  returned raw.
- Abuse: none new. The sweep is internal, and email volume goes down for groups.

### Rollback

Revert the merge and redeploy the backend, keeping the `challengeMembers.warning` line in the
schema. Convex refuses a deploy whose schema no longer matches stored rows, and the old code
ignores the field. Warnings standing at rollback are lost; the old sweep re-warns on its own
rule.

## Test plan

- Unit (`_shared/challengeInactivity.test.ts`): warn at 1, hold at 2, close at 3 once two days
  have passed since the warning, the join-day skip, `inactivityJudgeable`.
- Backend (`challengeInactivity.test.ts`, `challengeGroups.test.ts`, `challengeReopen.test.ts`):
  - two quiet members in one challenge are both warned on day 1 and both dropped on day 3;
  - a two-person challenge drops the quiet one and runs on;
  - a solo challenge closes;
  - nothing happens before the plan deadline;
  - an act today blocks a re-warn;
  - a warned member still gets the plan reminder;
  - a group's warning email goes to the quiet member only;
  - a legacy warning is migrated with two fresh days;
  - `warnings` in the view, with no user ids.
- Client unit (`challengeList.test.ts`): `warningSentence` for 1 and 2 days, and the ended
  sentence.
- e2e: `e2e/challenge-guest.spec.ts` still passes. A two-account sweep cannot run in e2e.

## Evidence (9 Dec 2026, worktree `l2-inactivity`, branch `feat/l2-inactivity-warn-1-drop-3`)

- Unit (`npx vitest run`): 608/608 (43 files), after the review fixes.
- Backend (`vitest.convex.config.ts`): 359/359 (26 files), after the review fixes. New or rewritten tests:
  - `challengeInactivity.test.ts`: pair warn and clear with no re-warn, pair drop, solo close,
    first-seen long run, legacy-slot move.
  - `challengeGroups.test.ts`: group email to the quiet member only, two quiet members of four.
  - `challengeReopen.test.ts` and `challengeEdits.test.ts`: updated to the new rule.
- `npx tsc -b`, `npx tsc -p convex --noEmit` and `npx eslint .` are clean. `npx vite build` is OK.
- e2e on port 5199 with `--retries=0`: 269/270. The one failure is the known port-only
  `calendar-sync.spec.ts:154`. The group fixture now carries two warnings, each shown once on its
  own row.
- The sweep with real accounts was not run in a browser. A two-account sweep cannot run in e2e;
  it is covered by convex-test.
- Dev backend not pushed: dev holds F1's functions for the live Google check.

### Security check (Feature)

- Flags: data access (new optional field on `challengeMembers`), email (row 9).
- Seven doors on the touched files: no new public function and no new argument.
  `challengeView.warnings` returns only `memberKey` (the member row id, already public to members)
  and the display name.
  - Test: `JSON.stringify(kinView)` does not contain Sam's user id.
  - The admin list adds `warnings` behind the existing `ADMIN_EMAILS` check.
- Email volume: down for groups, since warning emails now go to the quiet member only. The
  worst case per sweep stays one email per member per event.
- Secrets scan of the diff: none.
- Findings: none Critical, High or Medium.

### Code review (`/code-review` medium) and fixes

1. **Important, fixed.** When both members of a pair, or everyone in a group, were quiet, the
   first in join order was dropped and then the challenge closed for the rest. That left a
   former member of an ended challenge, who could neither read nor reopen it.
   - Fix: the sweep now judges every member before acting. If everyone would be dropped, the
     challenge closes for all and nobody is dropped.
   - Tests: "both members of a pair quiet" and "everyone in a group quiet".
2. **Fixed.** The dropped emails now have pair wording: "Your partner carries on", and "You carry
   on alone, and you can invite someone new".
3. **Fixed.** On the third quiet day the warning sentence names the plan deadline ("before
   10:00", "drops out at 10:00 today").
4. **Fixed.** The admin page lists every warned member. The validator comment no longer claims
   the warning is kept as a record after a close.
5. **Accepted, not changed.** A warning moved from the old single slot gets `missedSince` =
   yesterday, so the app reads it as one missed day even when the member has been quiet longer.
   That date is the timing guard that gives two fresh days, and the condition lasts at most two
   days after the deploy.
6. **Fixed.** The decision dates are consistent: the rule is from 7 Dec 2026, and pairs dropping
   the quiet member is from 9 Dec 2026.
