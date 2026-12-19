/**
 * components/planner/DayPlanner.tsx
 *
 * Today: one priority list (Top 3, High, Medium, Low) — plus the focus
 * timer and habits beside it on a wide screen, or behind the tab bar on a
 * phone.
 *
 * Time belongs to the calendar. The planner no longer sizes blocks, derives a
 * bedtime or asks for a day setup; a task gets a time by being scheduled into
 * the calendar (with a reminder), and work done gets recorded by the timer and
 * copied to the "Deepblock log" calendar. What stays here is what a calendar
 * cannot do: a short list of what matters, and an honest record of the hours
 * that actually went into it. The day's events are on the Calendar page
 * (/calendar), not here, so Today stays one list.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  FIXED_SECTIONS,
  type AppState,
  type HabitDefinition,
  type Task,
  type TaskSectionId,
} from "../../domain/types";
import { addDays, todayIso, computeAccountabilityStats } from "../../domain/dateUtils";
import { habitsFor } from "../../domain/habitDefaults";
import {
  blockAmountOptions,
  computeTaskProgress,
  listManualEntries,
  minTrackableMinutes,
  type BlockAmountOption,
} from "../../domain/taskProgress";
import { describeWorkLoss, summarizeTaskWork, taskWithDescendantIds } from "../../domain/workSafety";
import { normalizeFocusBlockMinutes, suggestedBreakMinutes } from "../../domain/focusBlocks";
import { computePerHabitStreaks, getAtRiskHabitIds, computeDailyDeepWorkMinutes } from "../../domain/stats";
import { getOrderedTasksForSection } from "../../domain/taskUtils";
import {
  dropRoot,
  EMPTY_GROUP_TEXT,
  isListEmpty,
  LIST_GROUP_NAMES,
  moveToPriority,
  NEW_TASK_GROUP,
  groupForNewTask,
  planCopyFromDay,
  priorityCaption,
  isHeldInTop3,
  isListGroup,
  HELD_IN_TOP3_NOTICE,
  type ListGroupId,
} from "../../domain/priorityList";
import { computeDayCompletion } from "../../domain/dayCompletion";
import { restoreDayTasks, useUndoableActions } from "../../hooks/useUndoableActions";
import { useTaskHandlers } from "../../hooks/useTaskHandlers";
import { useTouchReorder } from "../../hooks/useTouchReorder";
import { useCoarsePointer } from "../../hooks/useCoarsePointer";
import { useStuck } from "../../hooks/useStuck";
import { useCalendarConnection } from "../../hooks/useCalendarDay";
import { useWorkLog } from "../../hooks/useWorkLog";
import { useTaskSync } from "../../hooks/useTaskSync";
import { usePersonalReminders } from "../../hooks/usePersonalReminders";
import { useChallenges } from "../../hooks/useChallenges";
import { useChallengeSync } from "../../hooks/useChallengeSync";
import { buildChallengeSummary, challengeProgress } from "../../domain/challenge";
import { challengePillLabel } from "../../domain/challengeList";
import { ChallengeTodayBlock } from "../challenge/ChallengeTodayBlock";
import { JournalMicButton } from "../journal/JournalMicButton";
import { usePersistentState, getOrCreateDay } from "../../storage/localStorageState";
import { useAuth } from "../../contexts/AuthContext";
import { removeTaskFromGoogle, scheduleTaskInCalendar, unscheduleTaskFromCalendar } from "../../services/calendarSyncService";
import { playChime } from "../../audio/chimes";
import { UndoToast } from "./UndoToast";
import { TaskProgressSheet } from "./TaskProgressSheet";
import { CompletionClaimPrompt } from "./CompletionClaimPrompt";
import { DayHeader } from "./DayHeader";
import { SectionColumn } from "./SectionColumn";
import { PriorityList } from "./PriorityList";
import { ScheduleSheet, type ScheduleRequest } from "./ScheduleSheet";
import { AwayBlockClaim } from "./AwayBlockClaim";
import { SidebarCard } from "./SidebarCard";
import { MobileTabBar, type MobileTab } from "./MobileTabBar";
import { FocusBlockContext } from "./focusBlockContext";
import { DeepWorkTimer } from "../timer/DeepWorkTimer";
import { MobileFocusPanel } from "../timer/MobileFocusPanel";
import { FocusMode } from "../timer/FocusMode";
import { useDeepWorkTimer, type TimerTaskOption } from "../timer/useDeepWorkTimer";
import { HabitChecklist } from "../habits/HabitChecklist";
import { MobileHabitsPanel } from "../habits/MobileHabitsPanel";
import { HabitEditorModal } from "../habits/HabitEditorModal";
import { ErrorBoundary } from "../ErrorBoundary";
import { fillSourceLabels, pickFillSources } from "../../domain/fillSource";
import { TaskTitleSheet } from "./TaskTitleSheet";

function formatDateLabel(isoDay: string): string {
  const [year, month, day] = isoDay.split("-").map(Number);
  return new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" }).format(
    new Date(year!, month! - 1, day!),
  );
}

/**
 * How many "how long did that take?" prompts one tick may raise.
 *
 * Ticking a parent completes its subtasks too, and each of those may be work
 * worth recording - but a queue of prompts is a nag, and a nag is answered by
 * reflex rather than by remembering. Three is the most that still reads as a
 * question. The sheet logs the rest whenever the user wants.
 */
const MAX_COMPLETION_CLAIMS = 3;

/** Where new tasks go: High, under the Top 3. */
const LIST_SECTION_ID: TaskSectionId = NEW_TASK_GROUP;
/** Sections of older days, shown under the list only when they hold tasks. */
const LEGACY_SECTION_IDS: TaskSectionId[] = ["morningRoutine", "nightRoutine", "sideQuest"];

export function DayPlanner() {
  const [appState, baseUpdateAppState, isHydrating] = usePersistentState();
  /**
   * Every mutation goes through here. The undo gateway has to see all of them:
   * a change it cannot see is a change its snapshot could destroy.
   */
  const undoable = useUndoableActions(appState, baseUpdateAppState);
  const updateAppState = undoable.update;
  const { user } = useAuth();

  const [selectedDay, setSelectedDayRaw] = useState<string>(todayIso);
  const [, startDayTransition] = useTransition();
  const setSelectedDay = useCallback((next: string | ((prev: string) => string)) => {
    startDayTransition(() => setSelectedDayRaw(next));
  }, []);
  const isToday = selectedDay === todayIso();

  /**
   * Review is a separate route, so its copy of the tab bar hands the chosen tab
   * back through the URL. Without this, tapping Habits from Review landed on
   * the planner showing Today.
   */
  const [searchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [mobileTab, setMobileTab] = useState<MobileTab>(() =>
    tabParam === "focus" || tabParam === "habits" ? tabParam : "today",
  );
  // The URL can change while the planner stays mounted (a link to
  // `/?tab=habits` from inside the app); follow it, as it changes. Adjusted
  // during render rather than in an effect, so there is no frame of the old tab.
  const [seenTabParam, setSeenTabParam] = useState(tabParam);
  if (seenTabParam !== tabParam) {
    setSeenTabParam(tabParam);
    if (tabParam === "focus" || tabParam === "habits" || tabParam === "today") setMobileTab(tabParam);
  }

  // A minute tick, so the challenge countdowns move without a reload.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Today shows no calendar (it lives on /calendar); it only needs to know
  // whether Google is connected, for scheduling, the work log and task sync.
  const calendar = useCalendarConnection();
  useWorkLog(appState, calendar.connected);

  const dayState = useMemo(() => getOrCreateDay(appState, selectedDay), [appState, selectedDay]);
  const deepWorkMinutesToday = useMemo(
    () => computeDailyDeepWorkMinutes(appState.days[selectedDay]),
    [appState, selectedDay],
  );
  const dayCompletion = useMemo(() => computeDayCompletion(dayState.tasks), [dayState.tasks]);
  const nextListGroup = useMemo(() => groupForNewTask(dayState.tasks), [dayState.tasks]);
  const accountabilityStats = useMemo(
    () => computeAccountabilityStats(appState.activeDays ?? [], appState.days),
    [appState.activeDays, appState.days],
  );

  const {
    draggedTask,
    handleDragStart,
    handleDragEnd,
    handleDrop,
    handleSetPriority,
    peekDrag,
    handleSubtaskDragStart,
    handleSubtaskDragEnd,
    handleAddTask,
    handleToggleTask: handleToggleTaskBase,
    handleDeleteTask,
    handleAddTaskAbove,
    handleAddTaskBelow,
    handleAddSubtask,
    handleReorderTask,
    handleCopyFromDay,
    handleUpdateTask,
    handleApplyRemoteTaskChanges,
    handleSessionComplete,
    handleRecordAwaySession,
    handleLogManualMinutes,
    handleUndoManualMinutes,
    handleReattributeSession,
    handleAbandonTask,
    handleReorderSubtask,
    handleMoveSubtask,
  } = useTaskHandlers(updateAppState, selectedDay, dayState.tasks);

  // The day's tasks as Google Tasks, both ways. Off while hydrating: a
  // half-loaded day is not the day, and must not be mirrored as if it were.
  const taskSync = useTaskSync({
    date: selectedDay,
    tasks: dayState.tasks,
    enabled: calendar.tasksEnabled && !isHydrating,
    onPulled: handleApplyRemoteTaskChanges,
  });

  // ── Habits ────────────────────────────────────────────────────────────────
  const habits = habitsFor(appState);
  const habitIds = useMemo(() => habits.map((h) => h.id), [habits]);
  const habitStreaks = useMemo(
    () => computePerHabitStreaks(appState.days, habitIds, selectedDay),
    [appState.days, habitIds, selectedDay],
  );
  const atRiskHabitIds = useMemo(
    () => getAtRiskHabitIds(appState.days, habitIds, selectedDay),
    [appState.days, habitIds, selectedDay],
  );
  const [editHabitsOpen, setEditHabitsOpen] = useState(false);

  // ── Accountability challenge ──────────────────────────────────────────────
  // The partner never reads this planner; they read the summary published
  // here after every edit. Off while hydrating, like the Google mirror.
  // One summary, published once; the server fans it out to every running challenge.
  const { active: activeChallenges } = useChallenges();
  const challengeActive = activeChallenges.length > 0;
  const challengeSummary = useMemo(
    () => (challengeActive ? buildChallengeSummary(dayState, habits) : null),
    [challengeActive, dayState, habits],
  );
  useChallengeSync({ date: selectedDay, summary: challengeSummary, enabled: challengeActive && !isHydrating && isToday });

  // The daily "plan your day" email: switched on at first open, and taught the
  // usual planning time by the moment a day gets its first task.
  usePersonalReminders({ signedIn: Boolean(user) && !isHydrating, date: selectedDay, hasTask: dayState.tasks.length > 0 });
  const challengeDayLabel = challengePillLabel(activeChallenges.map((e) => challengeProgress(e.challenge, todayIso())));

  const handleToggleHabit = useCallback(
    (habitId: string, value: boolean) => {
      updateAppState((prev) => {
        const day = getOrCreateDay(prev, selectedDay);
        return {
          ...prev,
          days: {
            ...prev.days,
            [selectedDay]: { ...day, habitCompletions: { ...(day.habitCompletions ?? {}), [habitId]: value } },
          },
        };
      });
    },
    [updateAppState, selectedDay],
  );
  const handleSetIdentity = useCallback(
    (value: string) => updateAppState((prev) => ({ ...prev, identityStatement: value })),
    [updateAppState],
  );
  /** Removing a habit definition takes its history off every past day. */
  const handleSaveHabits = useCallback(
    (defs: HabitDefinition[]) => {
      undoable.run("Updated habits", () => updateAppState((prev) => ({ ...prev, habitDefinitions: defs })));
    },
    [undoable, updateAppState],
  );

  // ── Focus blocks ──────────────────────────────────────────────────────────
  /** The unit the whole planner counts in: one block, one run of the timer. */
  const blockMinutes = normalizeFocusBlockMinutes(appState.focusBlockMinutes);
  const breakMinutes = appState.focusBreakMinutes ?? suggestedBreakMinutes(blockMinutes);
  const [timerTaskId, setTimerTaskId] = useState<string | undefined>(undefined);
  const [progressSheetTaskId, setProgressSheetTaskId] = useState<string | null>(null);
  const [moveSubtaskId, setMoveSubtaskId] = useState<string | null>(null);
  const [blockNotice, setBlockNotice] = useState<string | null>(null);
  /**
   * Just-completed tasks whose progress rows are short, queued for logging.
   *
   * A queue rather than one, because ticking a parent ticks its subtasks with
   * it, and a subtask with an estimate is work that happened just as much as
   * its parent is.
   */
  const [completionClaims, setCompletionClaims] = useState<
    { taskId: string; title: string; options: BlockAmountOption[] }[]
  >([]);
  const completionClaim = completionClaims[0] ?? null;
  /** A task whose last block just filled, offered for ticking off. */
  const [doneOffer, setDoneOffer] = useState<{ taskId: string; title: string } | null>(null);

  /** Unfinished tasks big enough to track, offered to the timer for attribution. */
  const timerTaskOptions = useMemo<TimerTaskOption[]>(() => {
    const floor = minTrackableMinutes(blockMinutes);
    return dayState.tasks
      .filter((t) => !t.isDone && (t.durationMinutes ?? 0) >= floor)
      .map((t) => ({ id: t.id, title: t.title }));
  }, [dayState.tasks, blockMinutes]);

  /**
   * Record the block, then — if it was the one that filled the task's row —
   * offer to tick the task off. Offered, not done: the estimate is what the
   * work was expected to cost, not a definition of finished.
   */
  const handleSessionCompleteWithOffer = useCallback(
    (label: string, durationMinutes: number, taskId?: string, startedAt?: string) => {
      handleSessionComplete(label, durationMinutes, taskId, startedAt);
      if (!taskId) return;
      const task = dayState.tasks.find((t) => t.id === taskId);
      if (!task || task.isDone) return;
      const before = computeTaskProgress(task, dayState.deepWorkSessions, blockMinutes);
      if (!before || before.isComplete) return;
      if (before.totalMinutes + durationMinutes < before.goalMinutes) return;
      setDoneOffer({ taskId, title: task.title });
    },
    [handleSessionComplete, dayState.tasks, dayState.deepWorkSessions, blockMinutes],
  );

  // One countdown for the whole planner; the rail and the Focus tab are two views of it.
  const timer = useDeepWorkTimer({
    onSessionComplete: handleSessionCompleteWithOffer,
    taskOptions: timerTaskOptions,
    selectedTaskId: timerTaskId,
    onSelectTask: setTimerTaskId,
    blockMinutes,
    dayIso: selectedDay,
    onAwayBlockConfirmed: handleRecordAwaySession,
  });

  const handleStartBlock = useCallback(
    (taskId: string, minutes: number) => {
      const task = dayState.tasks.find((t) => t.id === taskId);
      const result = timer.startBlock({ taskId, minutes, label: task?.title });
      if (result === "busy") {
        // Name the way out. "Reset it" was the one action that destroyed the
        // minutes already earned.
        setBlockNotice(
          timer.hasBankableWork
            ? `A block is already running. Stop it from the timer to keep its ${timer.elapsedMinutes}m first.`
            : "A block is already running. Stop it from the timer first.",
        );
      }
      return result;
    },
    [dayState.tasks, timer],
  );

  // ── Moving tasks ──────────────────────────────────────────────────────────
  /** Said when a subtask is dropped outside its parent: nothing moved, and why. */
  const SUBTASK_STAYS_NOTICE = "Subtasks stay inside their task. Use Move to another parent.";
  /** What a move did, read out by the list's live region ("Moved to Medium."). */
  const [listAnnouncement, setListAnnouncement] = useState("");
  /**
   * Where a task ended up, said after a drop or a priority change. Compared
   * with where it was, not with what was asked: a High task the rule pulls
   * into a short Top 3 has moved to the Top 3.
   */
  const announceLanding = (next: Task[], taskId: string, from: TaskSectionId) => {
    const landed = next.find((t) => t.id === taskId)?.sectionId;
    if (!landed || !isListGroup(landed) || landed === from) return;
    setListAnnouncement(`Moved to ${LIST_GROUP_NAMES[landed]}.`);
  };
  /**
   * Undo of a move puts back only the open day's task order, never a session
   * or another day (`restoreDayTasks`); the offer is also voided by any
   * change from another device (`useUndoableActions`).
   */
  const moveDate = selectedDay;
  const restoreMove = (before: AppState, current: AppState) => restoreDayTasks(before, current, moveDate);
  /** A drop, by mouse or finger. Undoable: the Top 3 rule may move a task nobody touched. */
  const handleDropOrRefuse = (sectionId: TaskSectionId, insertIndex: number) => {
    const payload = peekDrag();
    const task = payload ? dayState.tasks.find((t) => t.id === payload.taskId) : undefined;
    const outcome: { result: ReturnType<typeof handleDrop> } = { result: "none" };
    undoable.run(
      `Moved “${task?.title ?? "task"}”`,
      () => {
        outcome.result = handleDrop(sectionId, insertIndex);
        return outcome.result === "moved";
      },
      restoreMove,
    );
    const result = outcome.result;
    if (result === "refusedSubtask") setBlockNotice(SUBTASK_STAYS_NOTICE);
    else if (result === "none" && task && isHeldInTop3(dayState.tasks, task.id, sectionId)) {
      setBlockNotice(HELD_IN_TOP3_NOTICE);
    } else if (result === "moved" && task) {
      announceLanding(dropRoot(dayState.tasks, task.id, sectionId, insertIndex), task.id, task.sectionId);
    }
  };
  /** The Priority choice (⋮ menu, phone sheet): to the top of a group, or into the Top 3. */
  const handleChangePriority = (taskId: string, group: ListGroupId) => {
    const task = dayState.tasks.find((t) => t.id === taskId);
    if (!task) return;
    // Three tasks or fewer: every one is the Top 3. Say so rather than do nothing.
    if (isHeldInTop3(dayState.tasks, taskId, group)) {
      setBlockNotice(HELD_IN_TOP3_NOTICE);
      return;
    }
    const next = moveToPriority(dayState.tasks, taskId, group);
    if (next === dayState.tasks) return;
    undoable.run(`Moved “${task.title}” to ${LIST_GROUP_NAMES[group]}`, () => handleSetPriority(taskId, group), restoreMove);
    announceLanding(next, taskId, task.sectionId);
  };
  // A finger lifts a row from its handle at once, or anywhere else by
  // press-and-hold; a mouse on a touch device uses the handle too. A fine
  // pointer keeps HTML5 drag and drop.
  const isCoarsePointer = useCoarsePointer();
  const [dayHeaderRef, dayHeaderStuck] = useStuck<HTMLDivElement>();
  const touchReorder = useTouchReorder({
    enabled: isCoarsePointer,
    onDropRoot: (item, toSectionId, index) => {
      handleDragStart(item.sectionId, item.taskId);
      handleDropOrRefuse(toSectionId, index);
    },
    onDropSubtask: handleReorderSubtask,
    onRefuseSubtask: () => setBlockNotice(SUBTASK_STAYS_NOTICE),
  });

  useEffect(() => {
    if (!blockNotice) return;
    const id = window.setTimeout(() => setBlockNotice(null), 4000);
    return () => window.clearTimeout(id);
  }, [blockNotice]);

  const handleSetBlockLength = useCallback(
    (minutes: number, breakLength: number) => {
      updateAppState((prev) => ({ ...prev, focusBlockMinutes: minutes, focusBreakMinutes: breakLength }));
    },
    [updateAppState],
  );

  const focusBlockValue = useMemo(
    () => ({
      blockMinutes,
      breakMinutes,
      activeBlock: timer.activeBlock,
      startBlock: ({ taskId, minutes }: { taskId: string; minutes: number; label: string }) =>
        handleStartBlock(taskId, minutes),
    }),
    [blockMinutes, breakMinutes, timer.activeBlock, handleStartBlock],
  );

  /**
   * Desktop Focus: a running block covers the day. Dismissing is remembered
   * for as long as that block lasts; the next block starts clean.
   */
  const [focusDismissed, setFocusDismissed] = useState(false);
  const timerRunning = timer.status === "running" || timer.status === "paused";
  const [wasRunning, setWasRunning] = useState(timerRunning);
  if (wasRunning !== timerRunning) {
    setWasRunning(timerRunning);
    if (!timerRunning) setFocusDismissed(false);
  }

  const focusTaskProgress = useMemo(() => {
    const task = dayState.tasks.find((t) => t.id === timer.selectedTask?.id);
    return task ? computeTaskProgress(task, dayState.deepWorkSessions ?? [], blockMinutes) : null;
  }, [timer.selectedTask, dayState.tasks, dayState.deepWorkSessions, blockMinutes]);

  /** Blocks already banked today, so the running one can be numbered. */
  const completedBlocksToday = (dayState.deepWorkSessions ?? []).filter((s) => !s.cancelledAt).length;

  // ── Ticking, deleting, copying ────────────────────────────────────────────
  /**
   * Completing a task is the last moment anyone remembers how long it took, so
   * it is the moment to ask. Asked, never assumed: filling the row on
   * completion would make it a record of the plan rather than the work.
   */
  const handleToggleTask = useCallback(
    (taskId: string) => {
      const task = dayState.tasks.find((t) => t.id === taskId);
      handleToggleTaskBase(taskId);
      setDoneOffer((current) => (current?.taskId === taskId ? null : current));
      // Un-ticking is silent: taking a tick back is a correction, not an achievement.
      if (!task || task.isDone) return;

      const progress = computeTaskProgress(task, dayState.deepWorkSessions, blockMinutes);
      const musts = dayState.tasks.filter((t) => t.sectionId === "mustDo" && !t.parentId);
      const clearedTopThree =
        task.sectionId === "mustDo" && musts.length > 0 && musts.every((t) => t.id === taskId || t.isDone);
      playChime(clearedTopThree ? "dayComplete" : progress?.isComplete ? "taskComplete" : "taskTicked");

      // Everything this tick completed: the task, plus the subtasks it carried.
      const completed = [
        task,
        ...taskWithDescendantIds(dayState.tasks, taskId)
          .filter((id) => id !== taskId)
          .map((id) => dayState.tasks.find((t) => t.id === id))
          .filter((t): t is Task => Boolean(t) && !t!.isDone),
      ];
      const claims = completed
        .map((candidate) => {
          const candidateProgress = computeTaskProgress(candidate, dayState.deepWorkSessions, blockMinutes);
          if (!candidateProgress) return null;
          const options = blockAmountOptions(candidateProgress);
          return options.length === 0 ? null : { taskId: candidate.id, title: candidate.title, options };
        })
        .filter((claim): claim is NonNullable<typeof claim> => claim != null)
        .slice(0, MAX_COMPLETION_CLAIMS);
      if (claims.length > 0) setCompletionClaims(claims);
    },
    [dayState.tasks, dayState.deepWorkSessions, blockMinutes, handleToggleTaskBase],
  );

  // Offers write against whichever day is open, so leaving the day takes them with it.
  const [offersDay, setOffersDay] = useState(selectedDay);
  if (offersDay !== selectedDay) {
    setOffersDay(selectedDay);
    setCompletionClaims([]);
    setDoneOffer(null);
  }

  // An unanswered offer is an answer of "no".
  useEffect(() => {
    if (!doneOffer) return;
    const id = window.setTimeout(() => setDoneOffer(null), 12000);
    return () => window.clearTimeout(id);
  }, [doneOffer]);

  /** Calendar events of deleted tasks, removed once the delete can no longer be undone. */
  const pendingUnschedules = useRef<{ taskId: string; taskDate: string }[]>([]);
  /** Google Tasks of deleted tasks, likewise. A sync never deletes; only this does. */
  const pendingGoogleRemovals = useRef<{ taskId: string; taskDate: string }[]>([]);

  /**
   * Delete a task, stopping first if it would destroy work that cannot be
   * recovered. Timed sessions survive a deletion on their own (detached, not
   * dropped); hand-logged minutes on the task itself are what this asks about.
   */
  const handleDeleteTaskGuarded = useCallback(
    (taskId: string) => {
      const ids = taskWithDescendantIds(dayState.tasks, taskId);
      const summary = summarizeTaskWork(dayState, ids);
      if (summary.hasIrrecoverableWork) {
        const detail = describeWorkLoss(summary, ids.length);
        if (!window.confirm(`${detail}\n\nDelete anyway?`)) return;
      }
      const task = dayState.tasks.find((t) => t.id === taskId);
      undoable.run(`Deleted “${task?.title ?? "task"}”`, () => handleDeleteTask(taskId));
      if (task?.scheduledAt && calendar.connected) {
        pendingUnschedules.current.push({ taskId, taskDate: selectedDay });
      }
      if (calendar.tasksEnabled) {
        for (const id of ids) pendingGoogleRemovals.current.push({ taskId: id, taskDate: selectedDay });
      }
    },
    [dayState, handleDeleteTask, undoable, calendar.connected, calendar.tasksEnabled, selectedDay],
  );

  /** Abandoning is a delete with a note; its Google mirror goes the same way. */
  const handleAbandonTaskGuarded = useCallback(
    (taskId: string) => {
      const ids = taskWithDescendantIds(dayState.tasks, taskId);
      handleAbandonTask(taskId);
      if (calendar.tasksEnabled) {
        for (const id of ids) pendingGoogleRemovals.current.push({ taskId: id, taskDate: selectedDay });
      }
    },
    [dayState.tasks, handleAbandonTask, calendar.tasksEnabled, selectedDay],
  );

  /**
   * A deleted task's calendar event goes once the delete is final, not when it
   * happens: removing it straight away would leave Undo bringing back a task
   * whose reminder no longer exists. So it waits until no undo is on offer,
   * and then only removes the event if the task is in fact still gone.
   */
  useEffect(() => {
    if (undoable.entry) return;
    const stillThere = (p: { taskId: string; taskDate: string }) =>
      appState.days[p.taskDate]?.tasks.some((t) => t.id === p.taskId) ?? false;
    for (const p of pendingUnschedules.current.splice(0)) {
      if (stillThere(p)) continue;
      unscheduleTaskFromCalendar(p).catch((e) => console.warn("[schedule] could not remove event", e));
    }
    for (const p of pendingGoogleRemovals.current.splice(0)) {
      if (stillThere(p)) continue;
      removeTaskFromGoogle(p).catch((e) => console.warn("[task-sync] could not remove the Google Task", e));
    }
  }, [undoable.entry, appState.days]);

  // Offered while today's list is still empty (no task in any of its four
  // groups). The fill brings the source's Top 3 into today's Top 3 (any left
  // over join High) and its other groups, unticked, without times or logged
  // minutes, then applies the Top 3 rule.
  // A source with nothing new for today (every root already here) is never
  // offered: the click would do nothing and still leave an Undo behind.
  // Which day: the same weekday first, then yesterday, and when neither has
  // anything, the last day that does (`pickFillSources`).
  const copySources = useMemo(() => {
    if (!isListEmpty(dayState.tasks)) return [];
    const hasNew = (date: string) =>
      planCopyFromDay(appState.days[date]?.tasks ?? [], dayState.tasks, LIST_SECTION_ID).length > 0;
    const datesWithTasks = Object.keys(appState.days).filter((date) => (appState.days[date]?.tasks.length ?? 0) > 0);
    return pickFillSources(selectedDay, datesWithTasks, hasNew).map((source) => ({
      ...source,
      ...fillSourceLabels(source, selectedDay),
    }));
  }, [appState.days, dayState.tasks, selectedDay]);

  // A task added from a row's menu asks for its title in a sheet, not a browser
  // prompt (see TaskTitleSheet).
  const [titleAsk, setTitleAsk] = useState<{
    kind: "above" | "below" | "subtask";
    sectionId: TaskSectionId;
    taskId: string;
  } | null>(null);
  const titleAskTask = titleAsk ? (dayState.tasks.find((t) => t.id === titleAsk.taskId) ?? null) : null;
  const handleTitleAskSubmit = (title: string) => {
    if (!titleAsk) return;
    if (titleAsk.kind === "above") handleAddTaskAbove(titleAsk.sectionId, titleAsk.taskId, title);
    else if (titleAsk.kind === "below") handleAddTaskBelow(titleAsk.sectionId, titleAsk.taskId, title);
    else handleAddSubtask(titleAsk.taskId, title);
  };

  // ── Scheduling into the calendar ──────────────────────────────────────────
  const [scheduleTaskId, setScheduleTaskId] = useState<string | null>(null);
  const scheduleTask = useMemo(
    () => dayState.tasks.find((t) => t.id === scheduleTaskId) ?? null,
    [dayState.tasks, scheduleTaskId],
  );

  const handleSchedule = useCallback(
    async (task: Task, req: ScheduleRequest) => {
      if (calendar.connected) {
        const slot = await scheduleTaskInCalendar({
          taskId: task.id,
          taskDate: selectedDay,
          title: task.title,
          durationMinutes: req.durationMinutes,
          startTime: req.startTime,
        });
        handleUpdateTask(task.id, { scheduledAt: slot.startTime, durationMinutes: req.durationMinutes });
        return;
      }
      if (!req.startTime) throw new Error("Pick a time first.");
      handleUpdateTask(task.id, { scheduledAt: req.startTime, durationMinutes: req.durationMinutes });
    },
    [calendar.connected, selectedDay, handleUpdateTask],
  );

  const handleUnschedule = useCallback(
    async (task: Task) => {
      if (calendar.connected) {
        await unscheduleTaskFromCalendar({ taskId: task.id, taskDate: selectedDay });
      }
      handleUpdateTask(task.id, { scheduledAt: undefined });
    },
    [calendar.connected, selectedDay, handleUpdateTask],
  );

  // ── Progress sheet ────────────────────────────────────────────────────────
  const progressSheetTask = useMemo(
    () => dayState.tasks.find((t) => t.id === progressSheetTaskId) ?? null,
    [dayState.tasks, progressSheetTaskId],
  );
  const progressSheetProgress = useMemo(
    () => (progressSheetTask ? computeTaskProgress(progressSheetTask, dayState.deepWorkSessions, blockMinutes) : null),
    [progressSheetTask, dayState.deepWorkSessions, blockMinutes],
  );
  const attributionTargets = useMemo(() => {
    const floor = minTrackableMinutes(blockMinutes);
    return dayState.tasks
      .filter((t) => (t.durationMinutes ?? 0) >= floor)
      .map((t) => ({ id: t.id, title: t.title, isDone: t.isDone }));
  }, [dayState.tasks, blockMinutes]);

  // ── Lists ─────────────────────────────────────────────────────────────────
  const tasksBySection = useMemo(() => {
    const grouped = {} as Record<TaskSectionId, Task[]>;
    for (const section of FIXED_SECTIONS) grouped[section.id] = [];
    for (const task of dayState.tasks) grouped[task.sectionId]?.push(task);
    for (const key of Object.keys(grouped) as TaskSectionId[]) {
      grouped[key] = getOrderedTasksForSection(grouped[key] ?? []);
    }
    return grouped;
  }, [dayState.tasks]);

  // Days planned before the minimal rewrite keep their morning, night and
  // side-quest sections, so nothing recorded on them goes out of sight. New
  // days only ever use the one list.
  const legacySections = FIXED_SECTIONS.filter(
    (s) => LEGACY_SECTION_IDS.includes(s.id) && (tasksBySection[s.id]?.length ?? 0) > 0,
  );

  const renderSection = (
    section: (typeof FIXED_SECTIONS)[number],
    extra?: Partial<React.ComponentProps<typeof SectionColumn>>,
  ) => (
    <SectionColumn
      key={section.id}
      section={section}
      tasks={tasksBySection[section.id] ?? []}
      draggedTask={draggedTask}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDrop={(insertIndex: number) => handleDropOrRefuse(section.id, insertIndex)}
      onSetPriority={handleChangePriority}
      priorityCaption={(taskId) => priorityCaption(dayState.tasks, taskId)}
      touch={touchReorder}
      onSubtaskDragStart={handleSubtaskDragStart}
      onSubtaskDragEnd={handleSubtaskDragEnd}
      onSubtaskDropRefused={() => setBlockNotice(SUBTASK_STAYS_NOTICE)}
      onAddTask={LEGACY_SECTION_IDS.includes(section.id) ? (title, options) => handleAddTask(section.id, title, options) : undefined}
      onAddTaskAbove={(taskId) => setTitleAsk({ kind: "above", sectionId: section.id, taskId })}
      onAddTaskBelow={(taskId) => setTitleAsk({ kind: "below", sectionId: section.id, taskId })}
      onAddSubtask={(taskId) => setTitleAsk({ kind: "subtask", sectionId: section.id, taskId })}
      onToggleTask={handleToggleTask}
      onDeleteTask={handleDeleteTaskGuarded}
      onUpdateTask={handleUpdateTask}
      deepWorkSessions={dayState.deepWorkSessions}
      onStartBlock={handleStartBlock}
      onOpenProgressSheet={setProgressSheetTaskId}
      onScheduleTask={setScheduleTaskId}
      onMoveTaskUp={(taskId) => handleReorderTask(taskId, section.id, "up")}
      onMoveTaskDown={(taskId) => handleReorderTask(taskId, section.id, "down")}
      onAbandonTask={handleAbandonTaskGuarded}
      onReorderSubtask={handleReorderSubtask}
      onRequestMoveSubtask={setMoveSubtaskId}
      partnerVisible={challengeActive}
      {...extra}
    />
  );

  if (isHydrating) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="text-center">
          <div className="mx-auto mb-3 h-6 w-6 animate-spin rounded-full border-2 border-share-primary border-t-transparent" />
          <p className="text-sm text-share-onSurfaceVariant">Syncing your data…</p>
        </div>
      </div>
    );
  }

  return (
    <FocusBlockContext.Provider value={focusBlockValue}>
      <div className="mx-auto max-w-[720px] lg:grid lg:max-w-[1084px] lg:grid-cols-[minmax(0,720px)_300px] xl:grid-cols-[minmax(0,720px)_340px] lg:items-start lg:gap-6">
        {/* ── The day ─────────────────────────────────────────────────── */}
        <div className={`space-y-3 ${mobileTab !== "today" ? "hidden lg:block" : ""}`}>
          {/* A block that ran out while the app was closed, waiting to be claimed. */}
          {timer.pendingAwayBlock && (
            <AwayBlockClaim
              block={timer.pendingAwayBlock}
              taskTitle={
                appState.days[timer.pendingAwayBlock.dayIso]?.tasks.find(
                  (t) => t.id === timer.pendingAwayBlock?.taskId,
                )?.title
              }
              onConfirm={timer.confirmAwayBlock}
              onDiscard={timer.discardAwayBlock}
            />
          )}

          {/* Pinned while the day scrolls: the date, the stepper and the gauge stay in reach. */}
          <div
            ref={dayHeaderRef}
            data-tour="date-nav"
            data-testid="day-header"
            data-stuck={dayHeaderStuck ? "" : undefined}
            className="sticky-day-header"
          >
            <DayHeader
              dateLabel={formatDateLabel(selectedDay)}
              completion={dayCompletion}
              streak={accountabilityStats.streak}
              isToday={isToday}
              onPrevDay={() => setSelectedDay((current) => addDays(current, -1))}
              onNextDay={() => setSelectedDay((current) => addDays(current, 1))}
              onToday={() => setSelectedDay(todayIso())}
              deepWorkMinutesToday={deepWorkMinutesToday}
              challengeDayLabel={challengeDayLabel}
            />
          </div>

          {isToday && challengeActive && challengeSummary && (
            <ErrorBoundary fallback={null} resetKeys={[selectedDay]}>
              <ChallengeTodayBlock active={activeChallenges} now={now} summary={challengeSummary} date={selectedDay} />
            </ErrorBoundary>
          )}

          {calendar.connected && !calendar.tasksEnabled && (
            <p className="text-xs text-share-onSurfaceVariant">
              Your tasks are not on Google Calendar yet.{" "}
              <Link to="/calendar" className="font-semibold text-share-primary hover:underline">
                Reconnect Google
              </Link>{" "}
              once to add Google Tasks, and ticks will follow both ways.
            </p>
          )}

          {/* With no calendar card on Today, this is where an expired Google
              connection shows: task sync is what notices it. */}
          {taskSync.status === "reconnect" && (
            <p className="text-xs text-share-onSurfaceVariant">
              Google access has expired, so tasks are not syncing.{" "}
              <Link to="/calendar" className="font-semibold text-share-primary hover:underline">
                Reconnect Google
              </Link>
            </p>
          )}

          <ErrorBoundary
            resetKeys={[selectedDay]}
            fallback={(reset) => (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
                <p className="font-medium">This list hit a snag.</p>
                <p className="mt-1 text-amber-200/80">Your tasks are saved. Reload it to continue.</p>
                <button
                  type="button"
                  onClick={reset}
                  className="mt-3 rounded border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/30"
                >
                  Reload tasks
                </button>
              </div>
            )}
          >
            <PriorityList
              nextGroup={nextListGroup}
              onAdd={(title, options) => handleAddTask(LIST_SECTION_ID, title, options)}
              renderGroup={(group) =>
                renderSection(FIXED_SECTIONS.find((s) => s.id === group)!, {
                  variant: "group",
                  emptyText: EMPTY_GROUP_TEXT[group],
                })
              }
              beforeAdd={
                copySources.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {copySources.map((source) => (
                      <button
                        key={source.date}
                        type="button"
                        onClick={() => undoable.run(source.undoLabel, () => handleCopyFromDay(source.date, LIST_SECTION_ID))}
                        className="touch-target-coarse rounded-lg border border-share-outlineVariant/40 bg-share-surfaceContainer px-3 py-1.5 text-xs text-share-onSurface hover:border-share-primary/60 hover:text-share-primary"
                      >
                        {source.label}
                      </button>
                    ))}
                  </div>
                )
              }
            />
            <p className="sr-only" aria-live="polite">{listAnnouncement}</p>
            {legacySections.map((section) => renderSection(section))}
          </ErrorBoundary>

          {/* The journal's record button, with its own spacer; only for an account it is open to. */}
          <ErrorBoundary fallback={null}>
            <JournalMicButton />
          </ErrorBoundary>
        </div>

        {/* ── Rail (desktop): what you reach for while working ───────────── */}
        <aside className="hidden space-y-3 lg:sticky lg:top-4 lg:block lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto">
          <SidebarCard cardId="deepWorkTimer" title="Deep work timer">
            <DeepWorkTimer
              timer={timer}
              breakMinutes={breakMinutes}
              onSetBlockLength={handleSetBlockLength}
              onReturnToFocus={timerRunning && focusDismissed ? () => setFocusDismissed(false) : undefined}
            />
          </SidebarCard>
          <SidebarCard cardId="habits" title="Habits">
            <HabitChecklist
              habits={habits}
              completions={dayState.habitCompletions ?? {}}
              streaks={habitStreaks}
              atRiskHabitIds={atRiskHabitIds}
              identityStatement={appState.identityStatement ?? ""}
              onToggle={handleToggleHabit}
              onSetIdentity={handleSetIdentity}
              onEditHabits={() => setEditHabitsOpen(true)}
            />
          </SidebarCard>
        </aside>
      </div>

      {/* ── Phone destinations ────────────────────────────────────────── */}
      {mobileTab === "focus" && (
        <MobileFocusPanel
          timer={timer}
          breakMinutes={breakMinutes}
          onSetBlockLength={handleSetBlockLength}
          completedBlocksToday={completedBlocksToday}
          taskProgress={focusTaskProgress}
          onExit={() => setMobileTab("today")}
        />
      )}
      {mobileTab === "habits" && (
        <MobileHabitsPanel
          habits={habits}
          days={appState.days}
          selectedDay={selectedDay}
          completions={dayState.habitCompletions ?? {}}
          streaks={habitStreaks}
          atRiskHabitIds={atRiskHabitIds}
          identityStatement={appState.identityStatement ?? ""}
          onToggle={handleToggleHabit}
          onSetIdentity={handleSetIdentity}
          onEditHabits={() => setEditHabitsOpen(true)}
        />
      )}
      {/* Spacer so content doesn't hide behind the fixed MobileTabBar (68px
          plus the home-indicator inset; 4.5rem leaves a little air). */}
      <div className="h-[calc(4.5rem+env(safe-area-inset-bottom))] md:hidden short:hidden" />

      {/* ── Transient prompts ─────────────────────────────────────────── */}
      {blockNotice && (
        <div
          role="status"
          className="toast-dock mx-auto max-w-sm rounded-lg border border-share-tertiary/40 bg-share-surfaceContainerHigh px-3 py-2 text-center text-xs text-share-tertiary shadow-lg"
        >
          {blockNotice}
        </div>
      )}
      {doneOffer && (
        <div
          role="status"
          className="toast-dock mx-auto max-w-sm rounded-lg border border-share-primary/40 bg-share-surfaceContainerHigh px-3 py-2.5 shadow-lg"
        >
          <p className="text-xs text-share-onSurface">
            <span className="font-medium">{doneOffer.title}</span> has all its blocks in. Mark it done?
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => {
                const id = doneOffer.taskId;
                setDoneOffer(null);
                handleToggleTask(id);
              }}
              className="min-h-11 flex-1 rounded-md border border-share-primary/50 bg-share-surfaceContainer px-2 py-1 text-xs text-share-primary hover:border-share-primary hover:bg-share-primary/10"
            >
              Mark done
            </button>
            <button
              type="button"
              onClick={() => setDoneOffer(null)}
              className="min-h-11 rounded-md px-3 py-1 text-xs text-share-onSurfaceVariant hover:text-share-onSurface"
            >
              Not yet
            </button>
          </div>
        </div>
      )}
      {completionClaim && (
        <CompletionClaimPrompt
          key={completionClaim.taskId}
          title={completionClaim.title}
          queuedAfter={completionClaims.length - 1}
          options={completionClaim.options}
          onLog={(minutes) => {
            handleLogManualMinutes(completionClaim.taskId, minutes);
            setCompletionClaims((queue) => queue.slice(1));
          }}
          onDismiss={() => setCompletionClaims((queue) => queue.slice(1))}
        />
      )}

      {/* ── Overlays ──────────────────────────────────────────────────── */}
      {timerRunning && !focusDismissed && (
        <FocusMode
          timer={timer}
          progress={focusTaskProgress}
          completedBlocksToday={completedBlocksToday}
          deepMinutesToday={deepWorkMinutesToday}
          onLeave={() => setFocusDismissed(true)}
        />
      )}

      {titleAsk && titleAskTask && (
        <TaskTitleSheet
          title={titleAsk.kind === "subtask" ? "New subtask" : "New task"}
          description={
            titleAsk.kind === "subtask"
              ? `Under “${titleAskTask.title}”`
              : `${titleAsk.kind === "above" ? "Above" : "Below"} “${titleAskTask.title}”`
          }
          onSubmit={handleTitleAskSubmit}
          onClose={() => setTitleAsk(null)}
        />
      )}

      {scheduleTask && (
        <ScheduleSheet
          task={scheduleTask}
          defaultMinutes={blockMinutes}
          connected={calendar.connected}
          canConnect={Boolean(user)}
          onSchedule={(req) => handleSchedule(scheduleTask, req)}
          onUnschedule={() => handleUnschedule(scheduleTask)}
          onSaveLength={(minutes) => handleUpdateTask(scheduleTask.id, { durationMinutes: minutes })}
          onClose={() => setScheduleTaskId(null)}
        />
      )}

      {moveSubtaskId &&
        (() => {
          const subtask = dayState.tasks.find((t) => t.id === moveSubtaskId);
          if (!subtask) return null;
          const parents = dayState.tasks.filter(
            (t) => !t.parentId && t.id !== moveSubtaskId && t.id !== subtask.parentId,
          );
          return (
            // Over the tab bar (60), with the sheets (80); a bottom sheet on a
            // phone, a dialog on a wide screen.
            <div
              className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 sm:items-center"
              onClick={() => setMoveSubtaskId(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Move subtask"
                className="w-full max-w-sm rounded-t-2xl border border-share-outlineVariant/50 bg-share-surfaceContainerHigh p-4 pb-safe-nav shadow-2xl sm:rounded-lg sm:pb-4"
                onClick={(e) => e.stopPropagation()}
              >
                <h3 className="mb-3 text-sm font-semibold text-share-onBg">Move subtask to...</h3>
                <div className="max-h-64 space-y-1 overflow-y-auto">
                  {parents.map((parent) => (
                    <button
                      key={parent.id}
                      type="button"
                      className="w-full rounded px-3 py-2 text-left text-sm text-share-onSurface hover:bg-share-surfaceContainerHighest touch:min-h-11"
                      onClick={() => {
                        handleMoveSubtask(moveSubtaskId, parent.id);
                        setMoveSubtaskId(null);
                      }}
                    >
                      {parent.title}
                    </button>
                  ))}
                  {parents.length === 0 && (
                    <p className="px-3 py-2 text-sm text-share-onSurfaceVariant/60">No other tasks to move to.</p>
                  )}
                </div>
                <div className="mt-3 border-t border-share-outlineVariant/30 pt-3">
                  <button
                    type="button"
                    className="w-full rounded px-3 py-2 text-left text-sm text-share-onSurfaceVariant hover:bg-share-surfaceContainerHighest touch:min-h-11"
                    onClick={() => {
                      handleMoveSubtask(moveSubtaskId, null);
                      setMoveSubtaskId(null);
                    }}
                  >
                    Make it a top-level task
                  </button>
                  <button
                    type="button"
                    className="mt-1 w-full rounded px-3 py-1.5 text-center text-xs text-share-onSurfaceVariant hover:bg-share-surfaceContainerHighest touch:min-h-11"
                    onClick={() => setMoveSubtaskId(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {progressSheetTask && progressSheetProgress && (
        <TaskProgressSheet
          taskId={progressSheetTask.id}
          taskTitle={progressSheetTask.title}
          dayIso={selectedDay}
          progress={progressSheetProgress}
          manualEntries={listManualEntries(
            progressSheetTask.id,
            dayState.deepWorkSessions,
            progressSheetTask.manualLoggedMinutes,
          )}
          attributedSessions={dayState.deepWorkSessions.filter(
            (session) => session.taskId === progressSheetTask.id && !session.cancelledAt,
          )}
          attributionTargets={attributionTargets}
          onReattribute={handleReattributeSession}
          onLogManual={(minutes, interval) => handleLogManualMinutes(progressSheetTask.id, minutes, interval)}
          onUndoManual={(minutes) => handleUndoManualMinutes(progressSheetTask.id, minutes)}
          onStartBlock={(minutes) => handleStartBlock(progressSheetTask.id, minutes)}
          onClose={() => setProgressSheetTaskId(null)}
        />
      )}

      {editHabitsOpen && (
        <HabitEditorModal habits={habits} onSave={handleSaveHabits} onClose={() => setEditHabitsOpen(false)} />
      )}

      <MobileTabBar activeTab={mobileTab} onTabChange={setMobileTab} />
      <UndoToast entry={undoable.entry} onUndo={undoable.undo} onDismiss={undoable.dismiss} />
    </FocusBlockContext.Provider>
  );
}
