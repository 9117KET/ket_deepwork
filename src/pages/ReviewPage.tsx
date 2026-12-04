/**
 * pages/ReviewPage.tsx
 *
 * One question, one screen: did this week's work happen?
 *
 * Worked hours against the weekly goal, a row of blocks per day, and seven
 * days of each habit. Hand-logged time counts toward the goal exactly like timer time:
 * much real work is never run on the timer, and a week that left it out
 * reported less work than was done. Each day's row still shows which part was
 * logged by hand (faded, as on the task row), so the two stay distinguishable.
 * All seven rows share one scale (`blockScale`), so they compare by eye. Everything month-scale, the journal and the goal cascade were cut in
 * the minimal rewrite: the calendar and an AI assistant answer "how has the
 * month gone" better than a grid nobody opened. Their data is untouched in
 * `AppState`, so nothing recorded was lost by removing the screens.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppChrome } from "../components/layout/AppChrome";
import { AccountMenu } from "../components/nav/AccountMenu";
import { MobileTabBar } from "../components/planner/MobileTabBar";
import { ChallengeReviewSection } from "../components/challenge/ChallengeReviewSection";
import { useAuth } from "../contexts/AuthContext";
import { markGuestSession } from "../storage/guestSession";
import { addDays, todayIso, weekForDay } from "../domain/dateUtils";
import { computeHabitWeek, countHabitWeekDone } from "../domain/habitWeek";
import { blockFills, blockScale, weekGoalLine } from "../domain/blockStrip";
import { formatMinutes } from "../domain/taskProgress";
import { BlockStrip } from "../components/ui/BlockStrip";
import {
  computeDailyDeepWorkMinutes,
  computeDailySelfReportedMinutes,
} from "../domain/stats";
import { habitsFor } from "../domain/habitDefaults";
import { usePersistentState } from "../storage/localStorageState";
import { useIsAdmin } from "../hooks/useIsAdmin";

const DEFAULT_GOAL_HOURS = 20;
const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HABIT_MARK: Record<string, string> = {
  done: "bg-share-primary",
  broke: "bg-share-tertiary",
  missed: "bg-share-hairline",
};

function formatHours(minutes: number): string {
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

function formatWeekRange(dates: string[]): string {
  const fmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  const toDate = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y!, m! - 1, d!);
  };
  return `${fmt.format(toDate(dates[0]!))} – ${fmt.format(toDate(dates[6]!))}`;
}

export function ReviewPage() {
  const { user, loading, signOut } = useAuth();
  const isAdmin = useIsAdmin();
  const navigate = useNavigate();
  const [appState, updateAppState, isHydrating] = usePersistentState();
  const today = todayIso();
  const [weekAnchor, setWeekAnchor] = useState(today);

  /*
   * Review serves planner data to anyone who opens it, signed in or not, so a
   * guest who lands here and taps Today should not meet a sign-in form for
   * data they are already looking at.
   */
  useEffect(() => {
    if (!loading && !user) markGuestSession();
  }, [loading, user]);

  const userInitial = useMemo(() => {
    const firstChar = (user?.email ?? "").trim().charAt(0);
    return firstChar ? firstChar.toUpperCase() : "U";
  }, [user]);

  const handleSignOut = useCallback(async () => {
    const error = await signOut();
    if (error) console.error("[auth] Failed to sign out", error);
  }, [signOut]);

  const weekDates = useMemo(() => weekForDay(weekAnchor).days, [weekAnchor]);
  const isCurrentWeek = weekDates.includes(today);

  const earnedByDay = useMemo(
    () => weekDates.map((iso) => computeDailyDeepWorkMinutes(appState.days[iso])),
    [appState.days, weekDates],
  );
  const handByDay = useMemo(
    () => weekDates.map((iso) => computeDailySelfReportedMinutes(appState.days[iso])),
    [appState.days, weekDates],
  );
  const workedByDay = earnedByDay.map((m, i) => m + handByDay[i]!);
  const workedMinutes = workedByDay.reduce((a, b) => a + b, 0);
  const handMinutes = handByDay.reduce((a, b) => a + b, 0);

  const goalHours = appState.deepWorkGoalHoursPerWeek ?? DEFAULT_GOAL_HOURS;
  const goalRatio = goalHours > 0 ? Math.min(1, workedMinutes / 60 / goalHours) : 0;
  const scale = blockScale(Math.max(...workedByDay));
  const goalLine = weekGoalLine(workedMinutes, goalHours, isCurrentWeek ? 6 - weekDates.indexOf(today) : null);

  const setGoalHours = useCallback(
    (hours: number) => {
      if (!Number.isFinite(hours) || hours <= 0) return;
      updateAppState((prev) => ({ ...prev, deepWorkGoalHoursPerWeek: hours }));
    },
    [updateAppState],
  );

  // Seven days ending on the last day of the shown week (or today, if sooner).
  const habitUntil = isCurrentWeek ? today : weekDates[6]!;
  const habits = habitsFor(appState);

  const trailing = (
    <AccountMenu
      dropUp
      userInitial={userInitial}
      userEmail={user?.email}
      items={[
        { kind: "action", key: "planner", label: "Back to today", onSelect: () => navigate("/") },
        { kind: "action", key: "challenge", label: "Challenges", onSelect: () => navigate("/challenge"), hidden: !user },
        { kind: "action", key: "admin", label: "Admin", onSelect: () => navigate("/admin/challenges"), hidden: !isAdmin },
        { kind: "separator", key: "sep-1", hidden: !user },
        {
          kind: "action",
          key: "signout",
          label: "Sign out",
          onSelect: () => void handleSignOut(),
          muted: true,
          hidden: !user,
        },
      ]}
    />
  );

  if (loading || isHydrating) {
    return (
      <AppChrome showCalendarLink={Boolean(user)} trailing={trailing}>
        <div className="flex min-h-[50dvh] items-center justify-center text-share-onSurfaceVariant">
          <p className="text-sm">Loading your week…</p>
        </div>
      </AppChrome>
    );
  }

  return (
    <AppChrome showCalendarLink={Boolean(user)} trailing={trailing}>
      <div className="mx-auto max-w-xl px-4 py-5 pb-28 md:py-8 md:pb-10">
        {/* Week stepper */}
        <header className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setWeekAnchor((a) => addDays(a, -7))}
            className="touch-target flex items-center justify-center rounded-xl text-share-onSurfaceVariant hover:bg-share-surfaceContainerHigh"
            aria-label="Previous week"
          >
            <span className="material-symbols-outlined" aria-hidden="true">chevron_left</span>
          </button>
          <div className="text-center">
            <h1 className="page-title">
              {isCurrentWeek ? "This week" : "Week"}
            </h1>
            <p className="mt-0.5 text-xs text-share-onSurfaceVariant">{formatWeekRange(weekDates)}</p>
          </div>
          <button
            type="button"
            onClick={() => setWeekAnchor((a) => addDays(a, 7))}
            disabled={isCurrentWeek}
            className="touch-target flex items-center justify-center rounded-xl text-share-onSurfaceVariant hover:bg-share-surfaceContainerHigh disabled:opacity-30"
            aria-label="Next week"
          >
            <span className="material-symbols-outlined" aria-hidden="true">chevron_right</span>
          </button>
        </header>

        {/* Worked time against the goal */}
        <section className="mt-6">
          <div className="flex items-center justify-between">
            <h2 className="text-section text-share-onBg">Deep work</h2>
            <label className="flex items-center gap-1.5 text-xs text-share-onSurfaceVariant">
              Goal
              <input
                type="number"
                name="weekly-goal-hours"
                autoComplete="off"
                min={1}
                max={80}
                inputMode="numeric"
                value={goalHours}
                onChange={(e) => setGoalHours(Number(e.target.value))}
                className="min-h-[44px] w-14 rounded-lg border border-share-outlineVariant bg-transparent px-2 text-right text-base text-share-onSurface sm:text-sm"
                aria-label="Weekly deep work goal in hours"
              />
              h
            </label>
          </div>
          <p className="stat-number mt-1 text-share-onBg">
            {formatHours(workedMinutes)}
            <span className="font-shareSans text-sm font-semibold text-share-onSurfaceVariant"> / {goalHours}h</span>
          </p>
          <div
            className="mt-3 h-2.5 overflow-hidden rounded-sm bg-share-hairline"
            role="meter"
            aria-label="This week's deep work against the goal"
            aria-valuenow={Math.round(goalRatio * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={`${formatHours(workedMinutes)} of ${goalHours}h`}
          >
            <div className="h-full rounded-sm bg-share-primary" style={{ width: `${goalRatio * 100}%` }} />
          </div>
          {goalLine && <p className="mt-2 text-xs text-share-onSurfaceVariant">{goalLine}</p>}
        </section>

        {/* A row of blocks per day, all on one scale */}
        <section className="mt-7">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-section text-share-onBg">Each day</h2>
            <p className="text-xs text-share-onSurfaceDim">One block is {formatMinutes(scale.minutesPerBlock)}</p>
          </div>
          <ul className="mt-2" data-testid="review-days">
            {weekDates.map((iso, i) => {
              const earned = earnedByDay[i]!;
              const hand = handByDay[i]!;
              const minutes = earned + hand;
              const isToday = iso === today;
              return (
                <li key={iso} className="flex h-8 items-center gap-3" aria-current={isToday ? "date" : undefined}>
                  <span className={`w-8 shrink-0 text-xs ${isToday ? "font-bold text-share-onBg" : "text-share-onSurfaceDim"}`}>
                    {WEEKDAY_NAMES[i]}
                  </span>
                  <span className="flex min-w-0 flex-1">
                    <BlockStrip
                      fills={blockFills(earned, hand, scale.blocks, scale.minutesPerBlock)}
                      className="h-2.5 flex-1 gap-[3px]"
                    />
                  </span>
                  <span className="w-10 shrink-0 text-right text-xs tabular-nums text-share-onSurfaceVariant">
                    {minutes > 0 ? formatHours(minutes) : <span aria-hidden="true">–</span>}
                    <span className="sr-only">
                      {minutes > 0 ? (hand > 0 ? `, ${formatMinutes(hand)} of it logged by hand` : "") : "nothing"}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-share-onSurfaceDim">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-3.5 rounded-sm bg-share-primary" />
              On the timer
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-3.5 rounded-sm bg-share-primary/45" />
              Logged by hand{handMinutes > 0 ? `: ${formatHours(handMinutes)}` : ""}
            </span>
          </p>
        </section>

        {/* Habits, seven days each */}
        {habits.length > 0 && (
          <section className="mt-7">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-section text-share-onBg">Habits</h2>
              <p className="text-xs text-share-onSurfaceDim">Last 7 days</p>
            </div>
            <ul className="mt-2">
              {habits.map((habit) => {
                const week = computeHabitWeek(appState.days, habit.id, habitUntil);
                return (
                  <li key={habit.id} className="flex min-h-[28px] items-center justify-between gap-3">
                    <span className="min-w-0 flex-1 truncate text-sm text-share-onSurface">{habit.label}</span>
                    <span className="flex shrink-0 items-center gap-1" role="img" aria-label={`${countHabitWeekDone(week)} of 7 days`}>
                      {week.map((d) => (
                        <span key={d.iso} title={d.iso} className={`h-2 w-3.5 rounded-sm sm:w-[18px] ${HABIT_MARK[d.state]}`} />
                      ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {user && <ChallengeReviewSection weekDates={weekDates} today={today} />}
      </div>
      <MobileTabBar activeTab={null} reviewActive onTabChange={(tab) => navigate(`/?tab=${tab}`)} />
    </AppChrome>
  );
}
