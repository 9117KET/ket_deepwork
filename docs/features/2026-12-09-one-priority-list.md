# One priority list (F2, launch step L3)

Tier: Feature (changes Today, the main screen; client only, no backend change, no data
migration). Plan: `docs/00-orchestration/runs/2026-12-07-esdras-feedback/01_PLAN.md`, F2.

## Brief

Today has two blocks: a Top 3 card and a "Tasks" list. People set their tasks, then have to
go back and pick a Top 3, and testers found the split confusing. Esdras's suggestion, in the
owner's words: "just a single block … the first 3 will be the automatically top 3, the next one
will be the high priority, the next one with the medium priority, and the last one will be the low
priority … with still all the functionalities of putting it in a calendar."

Owner's decision (7 Dec 2026): **movable labels.** New tasks go to High, you drag a task past the
"Medium" or "Low" label to lower it, and groups can be any size.

### Acceptance criteria

1. **One list.** Today shows one list under one heading, "Today's list". Its rows are, in order:
   - the Top 3 (rows numbered 1 to 3, after a "Top 3" label with its three progress pips);
   - a thin "High" label, then the High tasks;
   - a thin "Medium" label, then the Medium tasks;
   - a thin "Low" label, then the Low tasks.
   There is no second card. All four labels are always shown, even over an empty group.
2. **The first three are the Top 3, always.**
   - Adding, moving or deleting a task re-applies the rule in the same edit. Fill from yesterday
     does too.
   - While there are three or more tasks, the Top 3 holds exactly three.
   - A task moved into a full Top 3 pushes the third one to the top of High. The message "Top 3 is
     full" is gone.
   - A Top 3 task deleted or moved out is replaced by the first task below it: the top of High,
     else Medium, else Low.
   - Done tasks keep their place.
3. **New tasks go to High.** One "Add a task" field sits at the end of the list. A new task joins
   High, so while the Top 3 has fewer than three tasks it moves up into the Top 3. That means the
   first three tasks of an empty day become the Top 3.
4. **Dragging past a label changes priority.** This works with a mouse, with a finger on the
   handle, and with a finger held on the row.
   - Dropping a row between two rows gives it the priority of the group it lands in.
   - Dropping on a label puts it at the top of that group. This works for an empty group too.
   - Subtasks travel with their parent and never cross a label on their own, as today.
5. **Without dragging.**
   - The row's ⋮ menu (desktop) and action sheet (phone) offer "Priority" with Top 3, High,
     Medium and Low. The task moves to the top of the chosen group.
   - These replace "Move to Top 3" and "Move to Tasks".
   - Move up and Move down, and Alt+↑ / Alt+↓, still move a row one step within its group, and
     say so ("Moved up. 2 of 4 in High.").
6. **Scheduling stays on every row.** The time or length chip, Schedule (a calendar event with a
   reminder), the progress bar and the timer work exactly as now.
7. **Old days and other sections.**
   - A day planned before this change shows the same list.
   - Its morning, night and side-quest sections still show beneath it when they hold tasks.
   - Opening an old day rewrites nothing. The rule runs only on an edit.
8. **Challenge and day gauge unchanged.** The partner still sees the Top 3, because the Top 3 is
   still `sectionId: "mustDo"`, and the day gauge reads as before.
9. **Undo.** A drag or a priority change can be undone like the other moves today.

## Approval

Design approved by the owner on 9 Dec 2026 ("yep that is it, continue") from the canvas
https://claude.ai/artifact/CGsHwsDG6tYWxbmpyVLGvu (phone list, desktop mid-drag, phone sheet with a
four-way Priority choice). Medium and Low fill the Top 3 when High is empty.

## Design

### What changes for people

| Before | After |
|---|---|
| Top 3 card with its own "+ Add", up to three | The first three rows of the one list |
| "Tasks" list (High) under it | High, Medium and Low groups under thin labels |
| "Top 3 is full. Move one out first." | Dropping into the Top 3 pushes the third down |
| Removing a Top 3 task leaves a gap | The next task moves up |
| ⋮ → "Move to Top 3" / "Move to Tasks" | ⋮ → Priority: Top 3 / High / Medium / Low |
| Green "Top Three Priorities complete" banner | Gone. The chime for clearing the Top 3 stays, and the pips fill |
| Top 3 subtasks can only be ticked | Top 3 rows are full rows: subtasks can be edited and moved like any others |

### Structure

- Priority stays in `Task.sectionId` (`mustDo`, `highPriority`, `mediumPriority`,
  `lowPriority`). Order within a group stays the array order, as now. No new field, no migration,
  no backend change.
- **New pure rule `applyTop3Rule(tasks)`** in `src/domain/priorityList.ts`. It reads the list in
  display order (Top 3, then High, Medium and Low, each group in its own order, never raw array
  order) and returns tasks where:
  - the first three roots are `mustDo` and no other root is;
  - a promoted or demoted root moves with all its descendants to the right place (the top of
    High, or the end of the Top 3);
  - other days and other sections are untouched.
  It is unit-tested with shuffled arrays.
- **Where the rule runs.** Only inside the structural handlers in `useTaskHandlers`:
  - add, add above or below, delete;
  - move, drop, reorder;
  - turning a subtask into a task;
  - fill from yesterday.
  It runs in the same state update, never on render, hydration, sync or a tick.
- **One component.** `PriorityList` renders the four groups with the existing `SectionColumn` /
  `TaskItem` rows.
  - A `variant="group"` mode gives a thin label instead of a card header, ignores the stored
    collapse state, and has no add field.
  - The rank numbers 1 to 3 and the pips move into the Top 3 label row.
  - `MustDoPinnedHeader` is retired from Today.
- **Drop targets.** Each label is a drop target with `emptyListData`-style attributes, so a touch
  drag and a mouse drag can land on it, above all for an empty group.
  - `withoutNoop` keeps a drop that crosses a label even when the array index would not change.
- **Legacy sections.** `morningRoutine`, `nightRoutine` and `sideQuest` render below the list as
  today. `mediumPriority` and `lowPriority` are no longer "legacy": they are list groups.

### Apple Human Interface Guidelines

- `lists-and-tables.md › Best practices`: "People appreciate being able to reorder a list". One
  list with grouped headers is the platform's way to show priority groups (the grouped style "uses
  headers … to separate groups of data").
- `drag-and-drop.md › Best practices`: "Offer alternative ways to accomplish drag-and-drop
  actions", which is the Priority menu and Move up/down; and "Prefer letting people undo a
  drag-and-drop operation", which is criterion 9.
- `action-sheets.md › Best practices`: keep the title short. The Priority choice lives in the
  existing row sheet, not a new one.
- `accessibility.md`: labels are real text (not colour alone), rows keep 44px targets on touch,
  and every move is announced in a live region.

### Security

- Flags: none. The change is client only, with no new data, endpoint, auth or email.
- Each task's `sectionId` reaches the backend through the existing day sync and the challenge
  summary, both unchanged.
- Privacy: a private task still never reaches the partner, whatever its group.

### Risks and rollback

- **Risk:** the rule moves a task the person did not touch, when a Top 3 slot opens and the next
  task moves up. That is the intended rule; Undo covers it.
- **Rollback:** revert the merge. Vercel ships the old client, and the stored `sectionId` values
  are still the old ones, so no data needs undoing.

## Test plan

- **Unit (`priorityList.test.ts`):** fill the Top 3 from High, then Medium, then Low; push the
  third down when a fourth joins; subtasks travel with the parent; done tasks hold their place;
  other days untouched; shuffled input; idempotent (running it twice changes nothing).
- **Hook / handler (`useTaskHandlers`):**
  - add on an empty day gives Top 3 then High;
  - delete in the Top 3 promotes;
  - a drop across a label changes `sectionId`;
  - the Priority menu works;
  - fill from yesterday ends with the rule applied;
  - Undo restores the whole day.
- **e2e:**
  - Rewrite the Top 3 and Tasks assertions in about 20 specs to the new rule; don't delete them.
  - New `e2e/priority-list.spec.ts`:
    - mouse drag past the Medium label;
    - touch drag onto the empty Low label;
    - a fourth task into the Top 3 pushes one down;
    - Priority from the phone sheet;
    - keyboard Alt+↓ announcement;
    - 280 / 390 / 1280px with 44px targets.
  - Run e2e with `VITE_CONVEX_URL=https://ci-placeholder.invalid` before pushing (what broke #58).
- **Accessibility:** labels are headings (`h3`) within the list region, and the keyboard path is
  tried by hand.

## Evidence

Built 9 Dec 2026 on `feat/f2-one-priority-list` (worktree `l2-inactivity`, cut from `76d7348`).
Not committed.

### Commands and results

| Command | Result |
|---|---|
| `npm run lint` | clean, no findings |
| `npx tsc -b` | exit 0 |
| `npx vite build` | built |
| `npm test` (Vitest) | 44 files, 639 tests passed |
| `npm run test:convex` | 27 files, 377 tests passed |
| `npx playwright test` (full suite, port 5199, `VITE_CONVEX_URL=https://ci-placeholder.invalid`, `--retries=0`) | 290 passed, 3 skipped, 0 failed |

The 3 skips are the tests that need a real backend: `calendar-sync.spec.ts:138` and `:157`
(`NO_REAL_BACKEND`) and `first-screen.spec.ts:72`. The known failure at `calendar-sync.spec.ts:154`
sits in that skipped block, so this run did not exercise it.

Lint, `tsc -b`, the build and `npm test` were rerun on the final tree. So was
`priority-list.spec.ts`, after its Undo assertion was added: 14 passed.

The full suite ran three times:
- The first run predates the spec rewrites: 245 passed, 30 failed, all on pinned assertions.
- The second overlapped live source edits, so its result does not count.
- The third, on settled code, is the run in the table.

### Criteria and their proof

1. **One list.**
   - `e2e/priority-list.spec.ts` covers the structure: one h2 "Today's list"; four h3 labels; ranks
     1 to 3; "0 of 3 done"; "~1h30 left"; the empty-group texts.
   - The width loop runs at 280, 390 and 1280px.
2. **The rule.**
   - `src/domain/priorityList.test.ts` has 33 tests: fill order, overflow, subtasks at depth, done
     tasks, legacy sections untouched, idempotence, shuffled input, no mutation.
   - Deleting T2 promotes the top of High (e2e "delete promotes").
3. **New tasks go to High.**
   - Unit: add on an empty day.
   - e2e: add on an empty day with a morning task present.
   - `duration-chip.spec.ts` checks the "Add a task (goes to High)" field, and that "+ Add" is gone.
4. **Drag past a label.**
   - Mouse drag past the Medium label, with "Drop to make it Medium" shown mid-drag.
   - Drop on a label. A fourth task into the Top 3 pushes one down.
   - Finger drag onto the empty Low label.
   - `touch-reorder.spec.ts` and `drag-handle.spec.ts` are rewritten to the push-down rule.
   - A subtask drop is still refused (unit test).
5. **Without dragging.**
   - The ⋮ menu has four `menuitemradio` items plus the push caption.
   - The phone sheet has four 44px `aria-pressed` buttons.
   - Alt+↓ says "Moved down. 2 of 2 in High." and "Already last. 2 of 2 in High.".
   - `mobile-today` Move down stays within High.
6. **Scheduling stays.**
   - `minimal-today`, `duration-chip`, `mobile-today`, `session-attribution`,
     `completion-claim-blocks` and `work-safety` all pass unchanged in substance. Only their
     heading locator moved from "Tasks" to "Today's list".
7. **Old days.** The e2e test "an old day is not rewritten on open, reload or tick" covers this.
   The legacy sections still render: `mobile-redesign` checks "Reply to the funding email".
8. **Challenge unchanged.**
   - `challenge.test.ts` has a new test: a private task is never titled, whatever its group, after
     any move.
   - The summary code is untouched.
9. **Undo.**
   - A mouse drag across a label, then Undo, restores the day (e2e).
   - Delete, then promote, then Undo restores the day exactly (e2e).
   - A ⋮ menu Priority change to the Top 3, then Undo, restores tasks and sessions exactly (e2e).

### Tests changed on purpose

**Removed (dead code, not weakened coverage):** `wouldOverfillTop3` and its 3 unit tests in
`taskUtils.test.ts`. A full Top 3 now takes the task and pushes one down; it no longer refuses.

**Rewritten to the new rule:**
- **"Refused" tests now expect a push-down:**
  - `drag-handle.spec.ts`: the desktop drop on a full Top 3, the finger drag into a full Top 3, and
    the sheet test, which now checks the caption and uses the Top 3 button.
  - `touch-reorder.spec.ts`: the phone drag into the Top 3, the drag of a Top 3 row below a High
    row, and the sheet test, now Priority-based.
  - In the `touch-reorder` desktop tests, the checkbox-drag and the empty-Top-3 drop now expect
    the rule's fill. Alt+↓ is re-seeded with P1–P3 so High has three rows. The Enter-menu and
    keyboard tests now use the High radio.
- `fill-from-yesterday.spec.ts`: the fill is now offered only while today's list is empty.
  - "One Top 3 set, fill adds two" becomes "one Top 3 task means no fill offer".
  - A new case: a day with only a morning task is still offered the fill, and the rule holds
    after it.
- `work-safety.spec.ts` "undo puts back a whole copied day": the seed becomes a morning task, for
  the same reason. The assertion is tightened from a length to the exact tasks.
- `drag-handle-left.spec.ts`: "a Top 3 row with no handle" becomes "a done Top 3 row keeps its
  handle, and its rank sits between handle and checkbox". The "Top Three Priorities complete"
  banner is gone, and the test asserts that.
- `journal-recorder.spec.ts`: the record button's clearance is measured against the add field,
  which now ends the list, instead of the last task row.
- `sweep-followups.spec.ts`: Top 3 checkboxes are found through `[data-list-group="mustDo"]`.
- `mobile-today.spec.ts`: Move down is measured within the High group.
- **Heading locator only ("Tasks" to "Today's list"):** `completion-claim-blocks`, `crawl`,
  `focus-exit`, `minimal-today`, `mobile-redesign`, `mobile-today`, `session-attribution`,
  `work-safety`, `dnd-sleep-sidebar`.

**New:** `e2e/priority-list.spec.ts` has 14 tests, counting the width loop as three.

### Review passes

- **Web Interface Guidelines** (fetched 9 Dec 2026) over `PriorityList`, `SectionColumn`,
  `TaskItem`, `TaskActionSheet` and `DayPlanner`. Two findings, both fixed:
  - The push caption was not tied to the Top 3 choice. It now uses `aria-describedby`, in both the
    menu and the sheet.
  - Under 360px, the in-title rank could join the title's accessible name. It is now
    `content: attr() / ""`, asserted in e2e.
- **Not adopted:** the guideline's Title Case for headings. The project's writing rules use
  sentence case.
- **Narrow screens:** at 280px the rank column left Top 3 titles 14px wide. Under 360px the rank
  now moves into the title as a `::before`, and e2e asserts equal title width there.
- **`/secure` (client-only).** I read the flags table in `~/.claude/skills/secure/SKILL.md` (Stage 0)
  against the diff.
  - **Row 13 (rendering user content) applies.** Task titles now appear in four new places: the
    Top 3 push caption, the drop label's neighbour text, the Undo toast ("Moved “…” to Top 3") and
    the live announcement.
    - All four are React text nodes. `grep` finds no `dangerouslySetInnerHTML`, `innerHTML`,
      `eval` or `new Function` in the changed source (IN9 to IN12, WB5).
    - The narrow-screen `::before` reads only `data-rank-inline`, a number from 1 to 3.
  - **Rows 1 to 12 and 14 to 19 do not apply.** There is no table, Convex function, route, admin
    path, auth, payment, paid call, secret, dependency, upload, redirect, model, logging, CI or
    deploy change. The only storage touch is the existing `getOrCreateDay` import.
  - **Privacy edge.** The challenge summary code is unchanged. A new test in `challenge.test.ts`
    moves a private task into every group: it is never titled.
  - **Secrets scan of the diff:** nothing. The only hits are the "Secret top" fixture titles in
    that test.
  - **Findings:** none at any severity.

### Departures and judgement calls

- **The rank under 360px.** On a Fold cover screen the rank sits inside the title, as a
  `::before`, instead of between the handle and the checkbox.
  - Why: at 280px the rank column cost a Top 3 title 20px, leaving it 14px wide.
  - It relies on `content: attr() / ""`. A browser without that syntax shows no rank there.
- **The 44px gate in `priority-list.spec.ts`.** Row title buttons are left out of the check.
  - Each title is a second way into the row's sheet; the 44px ⋮ is the first.
  - Titles were already narrow at 280px before this change: High titles measure about 33px wide,
    and High rows have no rank.
  - The check still covers handles, checkboxes, chips and ⋮.
- **`journal-recorder.spec.ts`.** The list now ends with the add field, not a task row, so the
  record button's clearance is measured against that field. It no longer checks the last task row
  for overlap at the end of the scroll. A stronger version would check both.
- **"Drop into the Top 3".** This wording, for a drag into the Top 3, is mine. The spec gives only
  the "Drop to make it Medium" form.
- **Test plan.** The "Hook / handler" tests are pure-domain tests on the edits the hook calls,
  because there is no hook harness. The keyboard path is covered by e2e and was not tried by hand.
- **Web Interface Guidelines pass.** The fetch returned a paraphrased rule list, not the source
  text.
  - `PriorityList`, `TaskActionSheet` and the new `TaskItem` parts were read in full.
  - `SectionColumn` and `DayPlanner` got a diff-level read.

### Review round 1 (9 Dec 2026)

Where an item was a behaviour bug, the test was written first and seen to fail against the old code:
- **Domain tests (items 2 and 6):** the old calls were swapped back in for one run, and 2 tests
  failed.
- **e2e tests (items 1, 4 and 6):** run against the unwired UI, they failed: 4 tests, then 1 more
  for item 6.
- **Undo tests (item 3):** they failed until the functions existed.

1. **A Top 3 task that cannot leave.** With three list roots or fewer, choosing High, Medium or Low
   for a Top 3 task, or dropping it on another group, moves nothing. It now says why in a status
   toast: "Still in the Top 3. With three tasks or fewer, every task is in the Top 3."
   (`isHeldInTop3`, `HELD_IN_TOP3_NOTICE`).
   - The Priority choice shows the same hint as its caption.
   - Before, the move quietly reordered the task to rank 3 and only spoke through the sr-only live
     region. The domain test "Priority out of the Top 3 gives way when there are only three tasks"
     pinned that, and is rewritten to expect no change.
   - Tests: one domain test, and three e2e tests: the ⋮ menu with its caption, a drop on the Low
     label, and the phone sheet with its caption.
2. **A subtask made a task.** It no longer passes `moved`. `detachSubtask` keeps it out of a full
   Top 3, at the top of High, even when it sat early in the array. With a free seat, display order
   decides. Tested in the domain: Top 3 A, B, C with C's subtask S.
3. **Undo of a move.**
   - A drag or a priority change now restores only that day's `tasks` (`restoreDayTasks`), never
     sessions or another day.
   - Separately, `useUndoableActions` records every state its own updates produce. A state it did
     not produce that differs in a day, or in a setting (`isForeignChange`: a remote merge), moves
     the version, so a pending offer of any kind goes stale.
   - A remote pass that applied nothing (the `days` map copied, `activeDays` recomputed) does not
     count, so a signed-in user's Undo is not voided by their own sync echo.
   - Unit tests cover both: a session added after the move survives Undo, and another day is left
     untouched. Every existing undo test passes.
4. **The landing announcement.** It compares with the group the task came from. A High task pulled
   into a short Top 3 is "Moved to Top 3." (e2e).
5. **The Top 3 caption.** It is worked out by making the move (`top3PushedTitles`), so a Top 3
   holding more than three says "Top 3 moves 2 tasks down to the top of High." (domain test).
   `PriorityChoice.pushedTitle` is now `caption`, from `priorityCaption`.
6. **Add above or below in the Top 3.** `insertBeside` passes `moved` for the new task, so it stays
   where it was put. Above a row this already held, because display order seats it. Below the
   third row it used to fall to High, and an e2e test pins the fix. Also tested in the domain.
7. **The overload nudge.** `overloadThreshold`, `isOverloaded` and the badge are removed from
   `SectionColumn`. Nothing passed the prop.
8. **Stale comments.** The `useTaskHandlers` comment about the Top 3 cap is rewritten.
9. **`MustDoPinnedHeader` references.**
   - `CLAUDE.md` no longer names it for the progress boxes.
   - In `crawl.spec.ts`, the Top 3 test used to look for an input whose placeholder held "priority"
     or "must". None exists any more, so it silently fell through to a no-crash check. It now adds
     through "Add a task (goes to High)" and asserts the task appears, which is stronger than
     before.
10. **Checkbox alignment.** Every row of the list keeps the rank column, empty outside the Top 3
    (`rankColumn`), and progress bars indent to match.
    - Under 360px the column goes from every row; the in-title rank is unchanged.
    - The e2e width loop asserts one checkbox x across Top 3, High and Medium at 280, 390 and
      1280px, and equal title widths.
    - `drag-handle-left` now asserts the same inset for Top 3 and High rows; it used to pin +20px.

Round 1 results, all on the final tree:

| Check | Result |
|---|---|
| `npm run lint` | clean |
| `npx tsc -b` | exit 0 |
| `npx vite build` | built |
| `npm test` | 44 files, 649 tests passed |
| `npm run test:convex` | 27 files, 377 tests passed |
| Full Playwright suite (port 5199, placeholder Convex URL, `--retries=0`) | 295 passed, 3 skipped, 0 failed |

- **`npm test`:** 639 before. Added 4 domain tests and 6 undo tests, net 649.
- **Playwright:** 290 before, plus 5 new tests in `priority-list.spec.ts`. The same 3 real-backend
  tests skip.

## Change, 10 Dec 2026: the list fills three at a time

Owner, after using the shipped list: a new task should not always land in High.
Decision: a new task goes to the first group, in list order, holding fewer than
three roots (done tasks count, subtasks and old sections do not). Tasks 1-3 are
the Top 3, 4-6 High, 7-9 Medium, 10-12 Low, and every later task Low (owner's
choice for overflow). The add field names the group the next task joins.
Fill from yesterday is unchanged (rest to High).

- Code: `groupForNewTask` in `src/domain/priorityList.ts`, used by
  `handleAddTask` for list groups only; `PriorityList` takes `nextGroup`.
- Tests: 5 unit tests in `priorityList.test.ts`; e2e "the list fills three at a
  time" in `e2e/priority-list.spec.ts` (13 adds, checks each placeholder and the
  final groups).
- Evidence: tsc clean, lint clean, vitest 654 passed, Playwright 298/299 (the
  one failure is `calendar-sync` hard-coding port 5173 while run on 5199).
- Security: client only; no data access, auth or backend change (flags scan: none).
