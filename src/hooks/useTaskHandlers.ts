/**
 * hooks/useTaskHandlers.ts
 *
 * Extracts all task mutation handlers from DayPlanner so the component
 * file stays focused on layout and composition.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AbandonedTask,
  type AppState,
  type DeepWorkSession,
  type Task,
  type TaskSectionId,
  type TaskPatch,
} from "../domain/types";
import { deriveActiveDaysFromDays } from "../domain/dateUtils";
import { createTaskId, reorderTasks, getDescendantIds } from "../domain/taskUtils";
import {
  applyTop3Rule,
  copyFromDay,
  detachSubtask,
  dropRoot,
  groupForNewTask,
  insertBeside,
  isListGroup,
  moveToPriority,
  moveWithinGroup,
  NEW_TASK_GROUP,
  type ListGroupId,
} from "../domain/priorityList";
import {
  attributedTaskOnDay,
  blockDayIso,
  detachSessionsFromTasks,
  reattributeSession,
} from "../domain/workSafety";
import { withdrawManualMinutes } from "../domain/taskProgress";
import { getOrCreateDay } from "../storage/localStorageState";

/** Kept here for callers that imported it before the rule moved to the domain. */
export { planCopyFromDay } from "../domain/priorityList";

/**
 * Every structural edit (add, delete, move, drop, reorder, fill, priority)
 * re-applies the Top 3 rule in the same state update (`applyTop3Rule` in
 * domain/priorityList.ts). Nothing else does: not a tick, a rename, a remote
 * change from Google, hydration or sync. So opening an old day rewrites nothing.
 */
export function useTaskHandlers(
  updateAppState: (updater: (prev: AppState) => AppState) => void,
  selectedDay: string,
  /**
   * The open day's tasks as rendered, so a drop can be judged synchronously:
   * a subtask outside its parent is refused, and a drop that changes nothing
   * leaves no Undo.
   */
  dayTasks: Task[] = [],
) {
  const dayTasksRef = useRef(dayTasks);
  useEffect(() => {
    dayTasksRef.current = dayTasks;
  }, [dayTasks]);
  const [draggedTask, setDraggedTask] = useState<{
    sectionId: TaskSectionId;
    taskId: string;
  } | null>(null);

  /** Ref holds current drag payload so handleDrop always has it (avoids stale closure in production when drop runs after state was cleared). */
  const draggedTaskRef = useRef<{
    sectionId: TaskSectionId;
    taskId: string;
  } | null>(null);

  const handleDragStart = (sectionId: TaskSectionId, taskId: string) => {
    draggedTaskRef.current = { sectionId, taskId };
    setDraggedTask({ sectionId, taskId });
  };

  const handleDragEnd = () => {
    draggedTaskRef.current = null;
    setDraggedTask(null);
  };

  /**
   * A subtask being dragged by mouse. Lists reorder siblings themselves; this
   * is only here so a drop anywhere else (another list, another parent's row)
   * can say why nothing happened instead of doing nothing silently.
   */
  const draggedSubtaskRef = useRef<string | null>(null);
  const handleSubtaskDragStart = useCallback((subtaskId: string) => {
    draggedSubtaskRef.current = subtaskId;
  }, []);
  const handleSubtaskDragEnd = useCallback(() => {
    draggedSubtaskRef.current = null;
  }, []);

  const handleAddTask = (
    sectionId: TaskSectionId,
    title: string,
    options?: { durationMinutes?: number },
  ) => {
    updateAppState((prev) => {
      const existingDay = getOrCreateDay(prev, selectedDay);
      // Today's list fills three at a time (Top 3, High, Medium, Low); an old
      // day's own section keeps its new task. Appended to the end of its
      // group; the rule may then move it up.
      const target = isListGroup(sectionId) ? groupForNewTask(existingDay.tasks) : sectionId;
      const nextTasks: Task[] = applyTop3Rule([
        ...existingDay.tasks,
        {
          id: createTaskId(),
          title,
          sectionId: target,
          date: selectedDay,
          isDone: false,
          ...(options?.durationMinutes != null
            ? { durationMinutes: options.durationMinutes }
            : {}),
        },
      ]);

      return {
        ...prev,
        days: {
          ...prev.days,
          [selectedDay]: {
            ...existingDay,
            tasks: nextTasks,
          },
        },
      };
    });
  };

  const handleToggleTask = (taskId: string) => {
    updateAppState((prev) => {
      const existingDay = getOrCreateDay(prev, selectedDay);
      const task = existingDay.tasks.find((t) => t.id === taskId);
      const becomingDone = task ? !task.isDone : false;
      const descendantIds =
        becomingDone && task
          ? getDescendantIds(existingDay.tasks, taskId)
          : new Set<string>();
      const nextTasks = existingDay.tasks.map((t) => {
        if (t.id === taskId) return { ...t, isDone: !t.isDone };
        if (descendantIds.has(t.id)) return { ...t, isDone: true };
        return t;
      });
      const nextDays = {
        ...prev.days,
        [selectedDay]: { ...existingDay, tasks: nextTasks },
      };
      return {
        ...prev,
        days: nextDays,
        activeDays: deriveActiveDaysFromDays(nextDays),
      };
    });
  };

  const handleDeleteTask = (taskId: string) => {
    updateAppState((prev) => {
      const existingDay = getOrCreateDay(prev, selectedDay);
      const descendantIds = getDescendantIds(existingDay.tasks, taskId);
      const toRemove = new Set([taskId, ...descendantIds]);
      // A Top 3 seat that opens is taken by the next task down.
      const nextTasks = applyTop3Rule(existingDay.tasks.filter((t) => !toRemove.has(t.id)));
      const nextDays = {
        ...prev.days,
        [selectedDay]: {
          ...existingDay,
          tasks: nextTasks,
          // Minutes that were really worked survive the task they were worked
          // on. The session keeps counting toward the weekly total and carries
          // the old title in its label instead of a dangling id.
          deepWorkSessions: detachSessionsFromTasks(
            existingDay.deepWorkSessions,
            existingDay.tasks,
            [...toRemove],
          ),
        },
      };
      return {
        ...prev,
        days: nextDays,
        activeDays: deriveActiveDaysFromDays(nextDays),
      };
    });
  };

  const handleAddTaskAbove = (
    sectionId: TaskSectionId,
    beforeTaskId: string,
    rawTitle: string,
  ) => {
    const title = rawTitle.trim();
    if (!title) return;
    updateAppState((prev) => {
      const existingDay = getOrCreateDay(prev, selectedDay);
      const idx = existingDay.tasks.findIndex((t) => t.id === beforeTaskId);
      if (idx < 0) return prev;
      const newTask: Task = {
        id: createTaskId(),
        title,
        sectionId,
        date: selectedDay,
        isDone: false,
      };
      const nextTasks = insertBeside(existingDay.tasks, newTask, beforeTaskId, "above");
      return {
        ...prev,
        days: {
          ...prev.days,
          [selectedDay]: { ...existingDay, tasks: nextTasks },
        },
      };
    });
  };

  const handleAddTaskBelow = (
    sectionId: TaskSectionId,
    afterTaskId: string,
    rawTitle: string,
  ) => {
    const title = rawTitle.trim();
    if (!title) return;
    updateAppState((prev) => {
      const existingDay = getOrCreateDay(prev, selectedDay);
      const idx = existingDay.tasks.findIndex((t) => t.id === afterTaskId);
      const after = existingDay.tasks[idx];
      if (idx < 0 || !after) return prev;
      const newTask: Task = {
        id: createTaskId(),
        title,
        sectionId,
        date: selectedDay,
        isDone: false,
      };
      const nextTasks = insertBeside(existingDay.tasks, newTask, afterTaskId, "below");
      return {
        ...prev,
        days: {
          ...prev.days,
          [selectedDay]: { ...existingDay, tasks: nextTasks },
        },
      };
    });
  };

  const handleAddSubtask = (parentTaskId: string, rawTitle: string) => {
    const title = rawTitle.trim();
    if (!title) return;
    updateAppState((prev) => {
      const existingDay = getOrCreateDay(prev, selectedDay);
      const idx = existingDay.tasks.findIndex((t) => t.id === parentTaskId);
      const parent = existingDay.tasks[idx];
      if (idx < 0 || !parent) return prev;
      const newTask: Task = {
        id: createTaskId(),
        title,
        sectionId: parent.sectionId,
        date: parent.date,
        isDone: false,
        parentId: parentTaskId,
      };
      const nextTasks = [
        ...existingDay.tasks.slice(0, idx + 1),
        newTask,
        ...existingDay.tasks.slice(idx + 1),
      ];
      return {
        ...prev,
        days: {
          ...prev.days,
          [selectedDay]: { ...existingDay, tasks: nextTasks },
        },
      };
    });
  };

  /** Apply a pure edit to the open day's tasks, in one state update. */
  const editDayTasks = useCallback(
    (edit: (tasks: Task[]) => Task[]) => {
      updateAppState((prev) => {
        try {
          const existingDay = getOrCreateDay(prev, selectedDay);
          const nextTasks = edit(existingDay.tasks);
          // Same array: nothing moved. A different count: something went wrong,
          // and a day that loses a task loses the record of its work.
          if (nextTasks === existingDay.tasks || nextTasks.length !== existingDay.tasks.length) return prev;
          return {
            ...prev,
            days: {
              ...prev.days,
              [selectedDay]: { ...existingDay, tasks: nextTasks },
            },
          };
        } catch {
          return prev;
        }
      });
    },
    [updateAppState, selectedDay],
  );

  /** Move up / Move down, Alt+Arrow: one step within the task's group. */
  const handleReorderTask = useCallback(
    (taskId: string, _sectionId: TaskSectionId, direction: 'up' | 'down') => {
      editDayTasks((tasks) => moveWithinGroup(tasks, taskId, direction));
    },
    [editDayTasks],
  );

  /** Move a task (and its subtasks) to a section at the given insert index of its ordered list. */
  const handleMoveTask = (
    _fromSectionId: TaskSectionId,
    taskId: string,
    toSectionId: TaskSectionId,
    insertIndex: number,
  ) => {
    editDayTasks((tasks) => dropRoot(tasks, taskId, toSectionId, insertIndex));
  };

  /**
   * The Priority menu and sheet: the task, with its subtasks, to the top of
   * High, Medium or Low, or into the Top 3 (taking the third seat).
   */
  const handleSetPriority = useCallback(
    (taskId: string, group: ListGroupId) => {
      editDayTasks((tasks) => moveToPriority(tasks, taskId, group));
    },
    [editDayTasks],
  );

  /** What is being dragged right now, if anything (read before a drop). */
  const peekDrag = () => draggedTaskRef.current ?? draggedTask;

  /**
   * Drop the dragged root at `insertIndex` in the target section's ordered
   * list. Crossing a label changes its priority; dropping into a full Top 3
   * pushes the third task down. Returns "moved" only when something moved,
   * "refusedSubtask" when what was dragged is a subtask (those never leave
   * their parent by drag), and "none" otherwise.
   */
  const handleDrop = (
    targetSectionId: TaskSectionId,
    insertIndex: number,
  ): "moved" | "refusedSubtask" | "none" => {
    const payload = draggedTaskRef.current ?? draggedTask;
    try {
      if (!payload) {
        if (draggedSubtaskRef.current) {
          draggedSubtaskRef.current = null;
          return "refusedSubtask";
        }
        return "none";
      }
      const taskId = payload.taskId;
      const current = dayTasksRef.current;
      if (dropRoot(current, taskId, targetSectionId, insertIndex) === current) return "none";
      editDayTasks((tasks) => dropRoot(tasks, taskId, targetSectionId, insertIndex));
      return "moved";
    } finally {
      draggedTaskRef.current = null;
      setDraggedTask(null);
    }
  };

  /**
   * Fill the selected day from a source day ("Fill from yesterday"). The rules
   * are on `copyFromDay` in domain/priorityList.ts: the source's Top 3 into
   * the free seats, the rest to their groups, unticked, with lengths but no
   * times, then the Top 3 rule. No DeepWorkSession is ever created or moved.
   */
  const handleCopyFromDay = useCallback(
    (sourceDate: string, listSectionId: TaskSectionId = NEW_TASK_GROUP) => {
      updateAppState((prev) => {
        const sourceDayState = getOrCreateDay(prev, sourceDate);
        if (sourceDayState.tasks.length === 0) return prev;
        const existingDay = getOrCreateDay(prev, selectedDay);
        const nextTasks = copyFromDay(sourceDayState.tasks, existingDay.tasks, selectedDay, listSectionId);
        if (nextTasks === existingDay.tasks) return prev;
        return {
          ...prev,
          days: {
            ...prev.days,
            [selectedDay]: { ...existingDay, tasks: nextTasks },
          },
        };
      });
    },
    [selectedDay, updateAppState],
  );

  const handleUpdateTask = (taskId: string, patch: TaskPatch) => {
    updateAppState((prev) => {
      const existingDay = getOrCreateDay(prev, selectedDay);
      const nextTasks = existingDay.tasks.map((task) =>
        task.id === taskId ? { ...task, ...patch } : task,
      );
      return {
        ...prev,
        days: {
          ...prev.days,
          [selectedDay]: { ...existingDay, tasks: nextTasks },
        },
      };
    });
  };

  /**
   * Apply what changed in Google Tasks - a tick, an un-tick, a rename - to the
   * planner's copy. Only the named fields move; everything else on the task
   * (duration, schedule, logged work, subtasks) is the planner's alone. Done
   * state is applied per task, not cascaded: Google already reports each
   * subtask on its own.
   */
  const handleApplyRemoteTaskChanges = useCallback(
    (date: string, changes: Array<{ taskId: string; title?: string; isDone?: boolean }>) => {
      if (changes.length === 0) return;
      updateAppState((prev) => {
        const day = prev.days[date];
        if (!day) return prev;
        const byId = new Map(changes.map((c) => [c.taskId, c]));
        let changed = false;
        const nextTasks = day.tasks.map((task) => {
          const change = byId.get(task.id);
          if (!change) return task;
          const title = change.title ?? task.title;
          const isDone = change.isDone ?? task.isDone;
          if (title === task.title && isDone === task.isDone) return task;
          changed = true;
          return { ...task, title, isDone };
        });
        if (!changed) return prev;
        const nextDays = { ...prev.days, [date]: { ...day, tasks: nextTasks } };
        return { ...prev, days: nextDays, activeDays: deriveActiveDaysFromDays(nextDays) };
      });
    },
    [updateAppState],
  );

  /**
   * Record a completed deep work session into the current day. When the timer
   * was pointed at a task, `taskId` attributes the minutes to it - that is what
   * fills the task's progress boxes as earned rather than self-reported work.
   */
  const handleSessionComplete = useCallback((
    label: string,
    durationMinutes: number,
    taskId?: string,
    startedAt?: string,
  ) => {
    updateAppState((prev) => {
      // The block belongs to the day it STARTED on, not the day on screen when
      // it lands. Starting a block and paging back to yesterday to check
      // something used to write the whole session onto yesterday.
      const targetDay = blockDayIso(startedAt, selectedDay);
      const day = getOrCreateDay(prev, targetDay);
      const startedIso = startedAt ?? new Date(Date.now() - durationMinutes * 60_000).toISOString();
      // The timer holds its task from the start; keep it only while the task
      // still exists on the day the block is filed under.
      const attributed = attributedTaskOnDay(taskId, day.tasks);
      const session: DeepWorkSession = {
        id: `dw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label,
        durationMinutes,
        ...(attributed ? { taskId: attributed } : {}),
        startedAt: startedIso,
        finishedAt: new Date().toISOString(),
      };
      return {
        ...prev,
        days: {
          ...prev.days,
          [targetDay]: { ...day, deepWorkSessions: [...day.deepWorkSessions, session] },
        },
      };
    });
  }, [selectedDay, updateAppState]);

  /**
   * Record a block that ran to completion while the app was closed, against the
   * day it was started on rather than whichever day is on screen now.
   *
   * These are earned minutes, so they land in `deepWorkSessions` alongside
   * blocks watched from start to finish - the clock measured the same interval
   * either way, and the user has confirmed they worked it. The real start and
   * finish instants come from the stored block, so the session records when the
   * work happened rather than when it was claimed.
   */
  const handleRecordAwaySession = useCallback(
    (block: {
      dayIso: string;
      taskId?: string;
      label: string;
      minutes: number;
      startedAt: string;
      finishedAt: string;
    }) => {
      // The day the block STARTED, read from its start instant like the live
      // path. `block.dayIso` is only the fallback: a record written by an older
      // build carries the day that was on screen, not the day it started.
      const targetDay = blockDayIso(block.startedAt, block.dayIso);
      updateAppState((prev) => {
        const day = getOrCreateDay(prev, targetDay);
        const attributed = attributedTaskOnDay(block.taskId, day.tasks);
        const session: DeepWorkSession = {
          id: `dw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: block.label,
          durationMinutes: block.minutes,
          ...(attributed ? { taskId: attributed } : {}),
          startedAt: block.startedAt,
          finishedAt: block.finishedAt,
        };
        return {
          ...prev,
          days: {
            ...prev.days,
            [targetDay]: { ...day, deepWorkSessions: [...day.deepWorkSessions, session] },
          },
        };
      });
    },
    [updateAppState],
  );

  /**
   * Record a stretch of work the timer never saw.
   *
   * It lands in `deepWorkSessions` like any other block, marked
   * `source: 'manual'` - which is what keeps it out of every earned total while
   * still giving it the things a bare number on the task never had: a place in
   * the day, an entry that can be taken back on its own, and survival when the
   * task is deleted, since sessions are detached rather than dropped.
   *
   * `interval` is passed only when the person actually gave clock times. With
   * none, the entry records when it was claimed and says nothing about when it
   * was worked, because inventing a plausible interval is how a record stops
   * meaning anything.
   */
  const handleLogManualMinutes = useCallback(
    (
      taskId: string,
      minutes: number,
      interval?: { startedAt: string; finishedAt: string },
    ) => {
      const amount = Math.floor(minutes);
      if (!Number.isFinite(amount) || amount <= 0) return;
      updateAppState((prev) => {
        const day = getOrCreateDay(prev, selectedDay);
        const task = day.tasks.find((t) => t.id === taskId);
        if (!task) return prev;
        const loggedAt = new Date().toISOString();
        const session: DeepWorkSession = {
          id: `dw-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: task.title,
          durationMinutes: amount,
          taskId,
          source: 'manual',
          loggedAt,
          startedAt: interval?.startedAt ?? loggedAt,
          ...(interval ? { finishedAt: interval.finishedAt } : {}),
        };
        return {
          ...prev,
          days: {
            ...prev.days,
            [selectedDay]: { ...day, deepWorkSessions: [...day.deepWorkSessions, session] },
          },
        };
      });
    },
    [selectedDay, updateAppState],
  );

  /**
   * Take hand-logged minutes back. Self-reported time is the only kind the user
   * can remove - earned minutes are never touched here - and the newest entries
   * go first. Anything left over comes off the legacy per-task total, which is
   * where minutes logged before entries existed still live.
   */
  const handleUndoManualMinutes = useCallback((taskId: string, minutes: number) => {
    updateAppState((prev) => {
      const day = getOrCreateDay(prev, selectedDay);
      const { sessions, legacyRemainder } = withdrawManualMinutes(
        day.deepWorkSessions,
        taskId,
        minutes,
      );
      const nextTasks =
        legacyRemainder > 0
          ? day.tasks.map((task) => {
              if (task.id !== taskId) return task;
              const next = Math.max(0, (task.manualLoggedMinutes ?? 0) - legacyRemainder);
              return { ...task, manualLoggedMinutes: next === 0 ? undefined : next };
            })
          : day.tasks;
      return {
        ...prev,
        days: {
          ...prev.days,
          [selectedDay]: { ...day, tasks: nextTasks, deepWorkSessions: sessions },
        },
      };
    });
  }, [selectedDay, updateAppState]);

  /**
   * Point a recorded block at a different task, or at none.
   *
   * The one repair the ledger never had. Minutes earned against the wrong task
   * - a "Working on" picked in a hurry - could not be moved, only deleted along
   * with the task holding them. Nothing here changes how long anything was,
   * when it happened or whether it was earned; only what it was for.
   */
  const handleReattributeSession = useCallback(
    (sessionId: string, toTaskId: string | undefined) => {
      updateAppState((prev) => {
        const day = getOrCreateDay(prev, selectedDay);
        const sessions = reattributeSession(
          day.deepWorkSessions,
          sessionId,
          toTaskId,
          day.tasks,
        );
        return {
          ...prev,
          days: { ...prev.days, [selectedDay]: { ...day, deepWorkSessions: sessions } },
        };
      });
    },
    [selectedDay, updateAppState],
  );

  /** Consciously abandon a task (Drucker: abandonment as a success). */
  const handleAbandonTask = useCallback((taskId: string) => {
    updateAppState((prev) => {
      const existingDay = getOrCreateDay(prev, selectedDay);
      const task = existingDay.tasks.find((t) => t.id === taskId);
      if (!task) return prev;
      const descendantIds = getDescendantIds(existingDay.tasks, taskId);
      const toRemove = new Set([taskId, ...descendantIds]);
      // Abandoning removes the task like a delete, so its Top 3 seat is refilled.
      const nextTasks = applyTop3Rule(existingDay.tasks.filter((t) => !toRemove.has(t.id)));
      const abandoned: AbandonedTask = {
        id: taskId,
        title: task.title,
        sectionId: task.sectionId,
        abandonedAt: new Date().toISOString(),
      };
      return {
        ...prev,
        days: {
          ...prev.days,
          [selectedDay]: {
            ...existingDay,
            tasks: nextTasks,
            abandonedTasks: [...(existingDay.abandonedTasks ?? []), abandoned],
          },
        },
      };
    });
  }, [updateAppState, selectedDay]);

  const handleReorderSubtask = useCallback(
    (parentId: string, subtaskId: string, insertIndex: number) => {
      updateAppState((prev) => {
        try {
          const existingDay = getOrCreateDay(prev, selectedDay)
          const siblings = existingDay.tasks.filter(t => t.parentId === parentId)
          const fromIndex = siblings.findIndex(t => t.id === subtaskId)
          if (fromIndex < 0) return prev

          const reordered = reorderTasks(siblings, fromIndex, insertIndex)
          const withoutSiblings = existingDay.tasks.filter(t => t.parentId !== parentId)
          const parentIdx = withoutSiblings.findIndex(t => t.id === parentId)
          if (parentIdx < 0) return prev

          const nextTasks = [
            ...withoutSiblings.slice(0, parentIdx + 1),
            ...reordered,
            ...withoutSiblings.slice(parentIdx + 1),
          ]
          if (nextTasks.length !== existingDay.tasks.length) return prev
          return {
            ...prev,
            days: { ...prev.days, [selectedDay]: { ...existingDay, tasks: nextTasks } },
          }
        } catch {
          return prev
        }
      })
    },
    [updateAppState, selectedDay],
  )

  const handleMoveSubtask = useCallback(
    (subtaskId: string, newParentId: string | null) => {
      updateAppState((prev) => {
        try {
          const existingDay = getOrCreateDay(prev, selectedDay)
          const subtask = existingDay.tasks.find(t => t.id === subtaskId)
          if (!subtask) return prev

          if (newParentId === null) {
            // A new root in its parent's group, kept in place; it never takes
            // a seat from a task already in the Top 3.
            const nextTasks = detachSubtask(existingDay.tasks, subtaskId)
            return {
              ...prev,
              days: { ...prev.days, [selectedDay]: { ...existingDay, tasks: nextTasks } },
            }
          }

          const newParent = existingDay.tasks.find(t => t.id === newParentId)
          if (!newParent || newParentId === subtask.parentId) return prev

          const withoutSubtask = existingDay.tasks.filter(t => t.id !== subtaskId)
          const newParentIdx = withoutSubtask.findIndex(t => t.id === newParentId)
          if (newParentIdx < 0) return prev

          const moved: Task = { ...subtask, parentId: newParentId, sectionId: newParent.sectionId }

          let insertAfterIdx = newParentIdx
          for (let i = newParentIdx + 1; i < withoutSubtask.length; i++) {
            if (withoutSubtask[i]?.parentId === newParentId) {
              insertAfterIdx = i
            } else {
              break
            }
          }

          const nextTasks = [
            ...withoutSubtask.slice(0, insertAfterIdx + 1),
            moved,
            ...withoutSubtask.slice(insertAfterIdx + 1),
          ]
          if (nextTasks.length !== existingDay.tasks.length) return prev
          return {
            ...prev,
            days: { ...prev.days, [selectedDay]: { ...existingDay, tasks: nextTasks } },
          }
        } catch {
          return prev
        }
      })
    },
    [updateAppState, selectedDay],
  )

  return {
    draggedTask,
    handleDragStart,
    handleDragEnd,
    handleDrop,
    handleMoveTask,
    handleSetPriority,
    peekDrag,
    handleSubtaskDragStart,
    handleSubtaskDragEnd,
    handleAddTask,
    handleToggleTask,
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
  };
}
