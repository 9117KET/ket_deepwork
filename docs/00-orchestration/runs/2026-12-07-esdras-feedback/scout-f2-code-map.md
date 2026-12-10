# F2 code map (Explore agent, 9 Dec 2026, against origin/main 76d7348)

Line numbers are as of that commit; check them before relying on them.

## DayPlanner.tsx
- `LIST_SECTION_ID = "highPriority"` (:96), `LEGACY_SECTION_IDS` (:97) = morningRoutine, mediumPriority, lowPriority, nightRoutine, sideQuest.
- `tasksBySection` (:607-615): bucket per FIXED_SECTIONS id, each via `getOrderedTasksForSection`.
- `listSection` = highPriority with title "Tasks" (:617-620); `legacySections` = legacy ids holding tasks (:623-625).
- `renderSection(section, extra)` (:627-660) renders `<SectionColumn>` with drag/drop, touch, `onMoveToTop3` (`handleMoveToEnd(id, section.id, "mustDo")`), up/down, add, subtasks, schedule, progress, partnerVisible.
- JSX (:726-781): `<MustDoPinnedHeader …/>` (:742-762), fill buttons `copySources` (:764-777), `renderSection(listSection, {overloadThreshold: 7, addPlaceholder: "Add a task"})` (:779), legacy sections (:780).
- `TOP3_FULL_NOTICE` (:328), `SUBTASK_STAYS_NOTICE` (:326), `handleDropOrRefuse` (:329-333), `handleMoveToEnd` (:335-341, checks `wouldOverfillTop3`).
- "Top Three cleared" chime (:415-418): last open root mustDo ticked → `playChime("dayComplete")`.
- Touch: `useTouchReorder` enabled when `useCoarsePointer()` (:345-354); `onDropRoot(item, toSectionId, index)` = `handleDragStart(item.sectionId, item.taskId); handleDropOrRefuse(toSectionId, index)`.
- `timerTaskOptions` (:269-274): no sectionId logic.
- `copySources` (:526-535) only when every task today is `mustDo`.

## Order storage (no order field: array position filtered by sectionId)
- `taskUtils.ts`: `reorderTasks` (:8-19), `getOrderedTasksForSection` (:21-30, roots in array order each followed by its direct children), `TOP3_MAX = 3` (:48), `wouldOverfillTop3` (:54-59).
- `useTaskHandlers.ts`:
  - `handleAddTask` (:118-150) appends; `handleAddTaskAbove/Below` (:207-272); `handleAddSubtask` (:274-303) inherits parent sectionId.
  - `handleReorderTask(taskId, sectionId, up|down)` (:306-355) swaps with neighbour root; rebuilds `[other sections…, reordered section…, orphans]`.
  - `handleMoveTask(_from, taskId, toSectionId, insertIndex)` (:358-414) refuses overfill; moves task + descendants, re-flattens the day in FIXED_SECTIONS order (:401).
  - `handleDrop(targetSectionId, insertIndex)` (:422-486) → "moved" | "refusedSubtask" | "refusedFull" | "none"; same-section reorder or `handleMoveTask`.
  - `handleDragStart/End` (:95-103) ref + state. `handleReorderSubtask` (:793-823). `handleMoveSubtask(subtaskId, newParentId|null)` (:825-877).
  - `planCopyFromDay` (:43-72) mustDo roots fill free Top 3 slots, overflow to list section, other roots keep their sectionId; `handleCopyFromDay` (:502-521).
- Indices passed to drops are per-section ordered-list indices (subtasks included).

## Drag
- Desktop HTML5: `TaskItem` (:546-555) draggable, reports above/below (:295-306); `SectionColumn` (:149-164) → insertIndex; empty list drop zone `emptyListData(section.id)` (:273-294) "Nothing here yet."; subtask drag rules (:166-213).
- `MustDoPinnedHeader` own row drag (:105-151), `orderedIndexForRank` (:221-227), `top3-empty-drop` (:748-786).
- Touch `useTouchReorder.ts`: handle lifts at once, else 300ms hold; `rootRowData(sectionId, before, after)` (:94-101), `subtaskRowData` (:107-120), `emptyListData(sectionId)` (:123-125); `computeTarget` (:196-254) hit-tests `[data-reorder-row]` and `[data-reorder-empty]`, 40px nearest fallback; `withoutNoop` (:257-270). `DropLine` in TaskItem.tsx:92 (`data-drop-line`), `LIFTED_ROW_CLASS`.

## Keyboard and menus
- `TaskItem.handleGripKeyDown` (:517-533) Alt+Arrow → `SectionColumn.keyboardMove` (:234-244) with live text "Moved up. n of m.". Top 3 copy in MustDoPinnedHeader (:245-266).
- Top 3 grip menu (:829-882) Move up/down/Move to Tasks. TaskItem desktop menu "Move to Top 3" (:742-751). Phone `TaskActionSheet`: Move up/down (:131-133), Move to Top 3 (:135-136), Move to Tasks (:138-139), Move to another parent (:142-147). Small-screen arrow buttons TaskItem (:583-600), MustDoPinnedHeader (:658-675).

## Only in MustDoPinnedHeader
- "Top 3" overline (:585), 3 pips (:587-599), done % (:600), collapse (not persisted). Rank numbers (desktop :676-678, phone :415-417). All-done banner "Top Three Priorities complete" (:502-572). Empty text (:782-784). Tick-only subtasks `renderSubtasks` (:313-345, `ul aria-label="Subtasks of …"`). Click-to-edit title (:690-691). Hover private Eye toggle (:716-730), Remove X. "+ Add" (:603-611) with input "Add a top priority for today…" (:794-807).
- SectionColumn instead: "n/m done · ~Xh left" summary, overload badge, collapse persisted per section in `storage/uiPrefs.ts` (:124, :254).

## Other readers of mustDo
- `src/domain/challenge.ts:85-114` `buildChallengeSummary` (top3 = mustDo roots minus private; `top3FromTasks` fallback). Text line :212-213. MemberRow.tsx:114,159-162. Server validators unaffected.
- No sectionId use in dayCompletion, stats, review, sync.

## e2e pinned strings (rewrite, don't delete)
- heading "Tasks" exact: completion-claim-blocks:108, crawl:268, focus-exit:274, minimal-today:113,132, mobile-redesign:164, mobile-today:37, session-attribution:100, work-safety:147, dnd-sleep-sidebar:106,126,143 (`expandSection(page,'Tasks')`).
- "High Priority": crawl:121,301; `[data-tour="tasks-section"]` crawl:137.
- "Top 3 is full. Move one out first.": drag-handle:142,200,211, touch-reorder:230.
- "Top Three Priorities complete": drag-handle-left:181. `top3-empty-drop`: touch-reorder:361.
- "+ Add" / "Add a top priority for today…": duration-chip:262-269. "Add a task": duration-chip:274, fill-source:116,136. "Add task" button: fill-source:117, first-screen:34.
- "Move to Top 3"/"Move to Tasks": touch-reorder:112,209-251,391,411, drag-handle:210.
- Fill: fill-from-yesterday:134-201, fill-source:57, work-safety:480. "Subtasks of Ship the release": sweep-followups:45.
- Seeds with mustDo: drag-handle(-left), touch-reorder, dnd-sleep-sidebar:164-166, duration-chip, fill-*, sweep-followups, work-safety:468, e2e/helpers/mobile.ts:41. medium/low seeds: mobile-redesign:77, work-safety:471-472.

## FIXED_SECTIONS (types.ts:305-344)
mustDo "Your top 3 for today"/"Top 3"; highPriority "High Priority (Focus Tasks)"/"High priority"; mediumPriority "Medium Priority (Supplementary Tasks)"; lowPriority "Low Priority (Optional)"; morningRoutine, nightRoutine, sideQuest.
