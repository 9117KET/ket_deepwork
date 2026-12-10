import { describe, expect, it } from 'vitest'
import type { DayState, Task } from './types'
import {
  bothLockedDays,
  buildChallengeSummary,
  buildShareText,
  challengeDates,
  challengeProgress,
  dayCellState,
  dayCompletionPercent,
  extractInviteToken,
  seasonCompletion,
  formatDeepMinutes,
  jointStreak,
  memberSeason,
  seasonWeeks,
  reviewWeekElapsed,
} from './challenge'
import { applyTop3Rule, moveToPriority } from './priorityList'

const span = { startDate: '2026-10-01', endDate: '2026-12-31' }

function task(over: Partial<Task> & { id: string }): Task {
  return { title: over.id, sectionId: 'highPriority', date: '2026-10-22', isDone: false, ...over }
}

function makeDay(over: Partial<DayState> = {}): DayState {
  return { date: '2026-10-22', tasks: [], deepWorkSessions: [], ...over }
}

const habits = [
  { id: 'h1', label: 'Read' },
  { id: 'h2', label: 'Run' },
  { id: 'h3', label: 'Sleep by 11' },
]

describe('buildChallengeSummary', () => {
  it('titles the Top 3, counts the rest, and counts private tasks without titling them', () => {
    const day = makeDay({
      tasks: [
        task({ id: 'a', title: 'Write ch. 2', sectionId: 'mustDo', isDone: true }),
        task({ id: 'b', title: 'Secret', sectionId: 'mustDo', isPrivate: true }),
        task({ id: 'c', title: 'Call Ana', sectionId: 'mustDo' }),
        task({ id: 'd', title: 'Email', isDone: true }),
        task({ id: 'e', title: 'Therapy', isPrivate: true }),
        task({ id: 'f', title: 'Groceries' }),
        task({ id: 'g', title: 'sub of f', parentId: 'f', isDone: true }),
      ],
      habitCompletions: { h1: true, h2: false, h3: true },
    })
    const s = buildChallengeSummary(day, habits)
    expect(s.top3).toEqual([
      { title: 'Write ch. 2', isDone: true },
      { title: 'Call Ana', isDone: false },
    ])
    expect(s).toMatchObject({ tasksDone: 1, tasksTotal: 2, privateCount: 2, habitsDone: 2, habitsTotal: 3 })
    // The whole visible list travels, titles and done state; a subtask never does on its own.
    expect(s.tasks).toEqual([
      { title: 'Email', isDone: true },
      { title: 'Groceries', isDone: false },
    ])
    expect(JSON.stringify(s)).not.toContain('Secret')
    expect(JSON.stringify(s)).not.toContain('Therapy')
  })

  it('a private task is never titled, whatever its group on the one list, after any move', () => {
    const tasks = applyTop3Rule([
      task({ id: 'p1', title: 'Secret top', sectionId: 'mustDo', isPrivate: true }),
      task({ id: 'v1', title: 'Visible', sectionId: 'mustDo' }),
      task({ id: 'p2', title: 'Secret high', isPrivate: true }),
      task({ id: 'p3', title: 'Secret medium', sectionId: 'mediumPriority', isPrivate: true }),
      task({ id: 'p4', title: 'Secret low', sectionId: 'lowPriority', isPrivate: true }),
      task({ id: 'v2', title: 'Low visible', sectionId: 'lowPriority' }),
    ])
    const moved = moveToPriority(moveToPriority(tasks, 'p4', 'mustDo'), 'p1', 'mediumPriority')
    for (const list of [tasks, moved]) {
      const s = buildChallengeSummary(makeDay({ tasks: list }), habits)
      expect(JSON.stringify(s)).not.toMatch(/Secret/)
      expect(s.privateCount).toBe(4)
      // The Top 3 the partner sees is still the `mustDo` roots, minus private ones.
      const visibleTop3 = list.filter((t) => t.sectionId === 'mustDo' && !t.parentId && !t.isPrivate).map((t) => t.title)
      expect(s.top3.map((t) => t.title)).toEqual(visibleTop3)
    }
  })

  it('with no Top 3, leads with the first three visible tasks and counts only the rest', () => {
    const day = makeDay({
      tasks: [
        task({ id: 'a', title: 'Therapy', isPrivate: true }),
        task({ id: 'b', title: 'German', isDone: true }),
        task({ id: 'c', title: 'Gym' }),
        task({ id: 'd', title: 'Groceries' }),
        task({ id: 'e', title: 'Email', isDone: true }),
        task({ id: 'f', title: 'Laundry' }),
      ],
    })
    const s = buildChallengeSummary(day, [])
    expect(s.top3FromTasks).toBe(true)
    expect(s.top3).toEqual([
      { title: 'German', isDone: true },
      { title: 'Gym', isDone: false },
      { title: 'Groceries', isDone: false },
    ])
    expect(s).toMatchObject({ tasksDone: 1, tasksTotal: 2, privateCount: 1 })
    expect(JSON.stringify(s)).not.toContain('Therapy')
  })

  it('a Top 3 that is all private does not fall back to the list', () => {
    const day = makeDay({
      tasks: [task({ id: 'a', title: 'Secret', sectionId: 'mustDo', isPrivate: true }), task({ id: 'b', title: 'Gym' })],
    })
    const s = buildChallengeSummary(day, [])
    expect(s.top3).toEqual([])
    expect(s.top3FromTasks).toBeUndefined()
    expect(s).toMatchObject({ tasksDone: 0, tasksTotal: 1, privateCount: 1 })
  })

  it('counts earned minutes only, never hand-logged ones', () => {
    const day = makeDay({
      deepWorkSessions: [
        { id: 's1', label: 'x', durationMinutes: 50, startedAt: '2026-10-22T09:00:00Z', finishedAt: '2026-10-22T09:50:00Z' },
        { id: 's2', label: 'y', durationMinutes: 90, startedAt: '2026-10-22T10:00:00Z', finishedAt: '2026-10-22T11:30:00Z', source: 'manual' },
        { id: 's3', label: 'z', durationMinutes: 25, startedAt: '2026-10-22T12:00:00Z' },
      ],
    })
    expect(buildChallengeSummary(day, []).deepWorkMinutes).toBe(50)
  })

  it('an absent day is an empty summary', () => {
    expect(buildChallengeSummary(undefined, habits)).toEqual({
      top3: [],
      tasksDone: 0,
      tasksTotal: 0,
      tasks: [],
      privateCount: 0,
      deepWorkMinutes: 0,
      habitsDone: 0,
      habitsTotal: 3,
      plannedMinutes: 0,
      doneMinutes: 0,
    })
  })

  it('carries planned and done minutes, private tasks included', () => {
    const day = makeDay({
      tasks: [
        task({ id: 'a', durationMinutes: 60, isDone: true }),
        task({ id: 'b', durationMinutes: 120 }),
        task({ id: 'c', title: 'Therapy', durationMinutes: 30, isDone: true, isPrivate: true }),
      ],
    })
    const s = buildChallengeSummary(day, [])
    expect(s).toMatchObject({ plannedMinutes: 210, doneMinutes: 90 })
    expect(dayCompletionPercent(s)).toBe(42)
    expect(JSON.stringify(s)).not.toContain('Therapy')
  })

  it('rounds done minutes down and planned minutes to the nearest whole', () => {
    // A parent with three 10m subtasks, one done: 30m planned for the parent, 10m earned.
    const day = makeDay({
      tasks: [
        task({ id: 'p', durationMinutes: 25 }),
        task({ id: 's1', parentId: 'p', durationMinutes: 10, isDone: true }),
        task({ id: 's2', parentId: 'p', durationMinutes: 10 }),
        task({ id: 's3', parentId: 'p', durationMinutes: 10 }),
      ],
    })
    const s = buildChallengeSummary(day, [])
    expect(s.plannedMinutes).toBe(25)
    expect(s.doneMinutes).toBe(8) // 25 × 1/3 = 8.33, floored
  })

  it('a day with no tasks plans nothing, so it has no percentage', () => {
    const s = buildChallengeSummary(makeDay(), [])
    expect(s.plannedMinutes).toBe(0)
    expect(dayCompletionPercent(s)).toBeNull()
  })
})

describe('dayCompletionPercent', () => {
  const base = buildChallengeSummary(undefined, [])
  it('is null without the fields, with nothing planned, and for no summary', () => {
    const { plannedMinutes: _p, doneMinutes: _d, ...old } = base
    void _p
    void _d
    expect(dayCompletionPercent(old)).toBeNull()
    expect(dayCompletionPercent({ ...base, plannedMinutes: 0, doneMinutes: 0 })).toBeNull()
    expect(dayCompletionPercent(undefined)).toBeNull()
  })
  it('floors to a whole percent between 0 and 100', () => {
    expect(dayCompletionPercent({ ...base, plannedMinutes: 120, doneMinutes: 0 })).toBe(0)
    expect(dayCompletionPercent({ ...base, plannedMinutes: 100, doneMinutes: 64 })).toBe(64)
    expect(dayCompletionPercent({ ...base, plannedMinutes: 90, doneMinutes: 58 })).toBe(64) // 64.4
    expect(dayCompletionPercent({ ...base, plannedMinutes: 90, doneMinutes: 90 })).toBe(100)
  })
})

describe('seasonCompletion', () => {
  const base = buildChallengeSummary(undefined, [])
  const { plannedMinutes: _p, doneMinutes: _d, ...old } = base
  void _p
  void _d
  it('weights by minutes and skips rows without the fields', () => {
    const rows = [{ summary: { ...base, plannedMinutes: 100, doneMinutes: 50 } }, { summary: old }, { summary: { ...base, plannedMinutes: 100, doneMinutes: 100 } }]
    expect(seasonCompletion(rows)).toEqual({ planned: 200, done: 150, percent: 75 })
  })
  it('is null when nothing was planned', () => {
    expect(seasonCompletion([])).toEqual({ planned: 0, done: 0, percent: null })
    expect(seasonCompletion([{}, { summary: old }])).toEqual({ planned: 0, done: 0, percent: null })
  })
  it('is not an average of daily percentages', () => {
    // 1 of 10 and 90 of 90: daily average would be 55%, weighted is 91%.
    const rows = [{ summary: { ...base, plannedMinutes: 10, doneMinutes: 1 } }, { summary: { ...base, plannedMinutes: 90, doneMinutes: 90 } }]
    expect(seasonCompletion(rows).percent).toBe(91)
  })
})

describe('challengeProgress', () => {
  it('counts the day and what is left', () => {
    expect(challengeProgress(span, '2026-10-01')).toEqual({ dayNumber: 1, totalDays: 92, daysLeft: 91, phase: 'active' })
    expect(challengeProgress(span, '2026-10-22')).toEqual({ dayNumber: 22, totalDays: 92, daysLeft: 70, phase: 'active' })
    expect(challengeProgress(span, '2026-12-31')).toEqual({ dayNumber: 92, totalDays: 92, daysLeft: 0, phase: 'active' })
  })

  it('clamps outside the span', () => {
    expect(challengeProgress(span, '2026-09-20')).toEqual({ dayNumber: 1, totalDays: 92, daysLeft: 92, phase: 'upcoming' })
    expect(challengeProgress(span, '2027-01-05')).toEqual({ dayNumber: 92, totalDays: 92, daysLeft: 0, phase: 'ended' })
  })

  it('is unmoved by the DST change in the middle of the span', () => {
    const dates = challengeDates(span)
    expect(dates).toHaveLength(92)
    expect(dates[0]).toBe('2026-10-01')
    expect(dates[24]).toBe('2026-10-25')
    expect(dates[25]).toBe('2026-10-26')
    expect(dates[91]).toBe('2026-12-31')
  })
})

describe('dayCellState: today is not missed until it is over', () => {
  it('reads "not yet" for today with nothing recorded, and "missed" only once the day has passed', () => {
    expect(dayCellState(undefined, '2026-10-22', '2026-10-22')).toBe('future')
    expect(dayCellState({ date: 'x' }, '2026-10-22', '2026-10-22')).toBe('future')
    expect(dayCellState(undefined, '2026-10-21', '2026-10-22')).toBe('none')
  })
})

describe('dayCellState', () => {
  const tasks = { top3: [], tasksTotal: 1, privateCount: 0 }
  const empty = { top3: [], tasksTotal: 0, privateCount: 0 }

  it('a day still to come, and a day nobody touched', () => {
    expect(dayCellState(undefined, '2026-10-30', '2026-10-22')).toBe('future')
    expect(dayCellState(undefined, '2026-10-20', '2026-10-22')).toBe('none')
    expect(dayCellState({ date: 'x', summary: tasks }, '2026-10-20', '2026-10-22')).toBe('none')
  })

  it('a lock-in with a task is a full day, with no check-in', () => {
    expect(dayCellState({ date: 'x', planSetAt: 1, summary: tasks }, '2026-10-20', '2026-10-22')).toBe('full')
    expect(dayCellState({ date: 'x', planSetAt: 1, checkinAt: 2, summary: tasks }, '2026-10-22', '2026-10-22')).toBe('full')
  })

  it('a check-in with a task is a full day, with no lock-in', () => {
    expect(dayCellState({ date: 'x', checkinAt: 1, summary: tasks }, '2026-10-20', '2026-10-22')).toBe('full')
  })

  it('a day stamped with no task written does not count, on any past day', () => {
    expect(dayCellState({ date: 'x', planSetAt: 1, checkinAt: 2, summary: empty }, '2026-10-01', '2026-10-22')).toBe('noTasks')
    expect(dayCellState({ date: 'x', planSetAt: 1 }, '2026-10-20', '2026-10-22')).toBe('noTasks')
    expect(dayCellState({ date: 'x', checkinAt: 1, summary: empty }, '2026-10-20', '2026-10-22')).toBe('noTasks')
  })

  it('a row from before 7 Nov 2026 carries counts and no task list, and still counts', () => {
    const old = { top3: [{ title: 'Write', isDone: true }], tasksDone: 0, tasksTotal: 0, privateCount: 0 }
    expect(dayCellState({ date: 'x', planSetAt: 1, summary: old }, '2026-10-20', '2026-10-22')).toBe('full')
    expect(dayCellState({ date: 'x', planSetAt: 1, summary: { top3: [], tasksTotal: 0, privateCount: 2 } }, '2026-10-20', '2026-10-22')).toBe('full')
  })
})

describe('buildShareText', () => {
  const progress = challengeProgress(span, '2026-10-22')
  const summary = {
    top3: [
      { title: 'Write ch. 2', isDone: true },
      { title: 'Review PR', isDone: false },
    ],
    tasksDone: 1,
    tasksTotal: 3,
    privateCount: 1,
    deepWorkMinutes: 135,
    habitsDone: 6,
    habitsTotal: 10,
  }

  it('the morning line', () => {
    expect(buildShareText({ kind: 'plan', displayName: 'Kin', progress, summary })).toBe(
      ['Plan locked — Day 22/92 (70 left)', 'Top 3: ✅ Write ch. 2 · ⬜ Review PR', '+3 more, 1 private', '— Kin'].join('\n'),
    )
  })

  it('the evening line carries the facts, the confession and the note', () => {
    expect(
      buildShareText({ kind: 'checkin', displayName: 'Kin', progress, summary, note: ' Rough start, good finish. ', dontsBroken: ['No phone in bed'] }),
    ).toBe(
      [
        'Checked in — Day 22/92 (70 left)',
        'Top 3: ✅ Write ch. 2 · ⬜ Review PR',
        '+1/3 more, 1 private',
        'Deep work 2h15 · Habits 6/10',
        'Broke: No phone in bed',
        'Rough start, good finish.',
        '— Kin',
      ].join('\n'),
    )
  })

  it('formatDeepMinutes', () => {
    expect(formatDeepMinutes(0)).toBe('0m')
    expect(formatDeepMinutes(45)).toBe('45m')
    expect(formatDeepMinutes(60)).toBe('1h')
    expect(formatDeepMinutes(135)).toBe('2h15')
  })
})

describe('extractInviteToken', () => {
  it('accepts a link, a bare token, and nothing else', () => {
    expect(extractInviteToken('https://ket-deepwork.vercel.app/challenge/join?invite=abc-123-def')).toBe('abc-123-def')
    expect(extractInviteToken('  4f1c2e0a-9b7d-4c3e-8f2a-1b2c3d4e5f60 ')).toBe('4f1c2e0a-9b7d-4c3e-8f2a-1b2c3d4e5f60')
    expect(extractInviteToken('https://example.com/?code=abc')).toBeNull()
    expect(extractInviteToken('hello world')).toBeNull()
    expect(extractInviteToken('')).toBeNull()
  })
})

describe('week tallies', () => {
  const tasks = { top3: [], tasksTotal: 1, privateCount: 0 }
  const both = (date: string) => ({ date, planSetAt: 1, checkinAt: 2, summary: tasks })
  const planOnly = (date: string) => ({ date, planSetAt: 1, summary: tasks })
  const emptyDay = (date: string) => ({ date, planSetAt: 1, checkinAt: 2, summary: { top3: [], tasksTotal: 0, privateCount: 0 } })

  it('bothLockedDays counts the days that count for both members', () => {
    const mine = [planOnly('2026-10-19'), both('2026-10-20'), both('2026-10-21'), emptyDay('2026-10-22')]
    const partner = [both('2026-10-20'), planOnly('2026-10-21'), planOnly('2026-10-22')]
    expect(bothLockedDays(mine, partner, ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22'])).toBe(2)
  })

  it('jointStreak counts a locked plan as the whole day, and walks back from an unfinished today', () => {
    const mine = [both('2026-10-19'), planOnly('2026-10-20'), both('2026-10-21')]
    const partner = [both('2026-10-19'), both('2026-10-20'), planOnly('2026-10-21'), both('2026-10-22')]
    // Today (the 22nd) is unfinished for me: skipped, not a break.
    expect(jointStreak(mine, partner, '2026-10-22', '2026-10-01')).toBe(3)
    expect(jointStreak(mine, partner, '2026-10-21', '2026-10-01')).toBe(3)
    expect(jointStreak(mine, [], '2026-10-22', '2026-10-01')).toBe(0)
    // A gap ends it.
    expect(jointStreak([...mine, both('2026-10-17')], [...partner, both('2026-10-17')], '2026-10-22', '2026-10-01')).toBe(3)
    // The span's first day is the floor.
    expect(jointStreak(mine, partner, '2026-10-22', '2026-10-21')).toBe(1)
    // A day stamped on an empty list breaks the run.
    expect(jointStreak([both('2026-10-19'), emptyDay('2026-10-20'), both('2026-10-21')], partner, '2026-10-21', '2026-10-01')).toBe(1)
  })
})

describe('reviewWeekElapsed', () => {
  const week = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']
  const span = { startDate: '2026-10-01', endDate: '2026-12-31' }

  it('counts only reached days inside the span', () => {
    // The season starts on Thursday the 1st; today is Saturday the 3rd.
    expect(reviewWeekElapsed(week, '2026-10-03', span)).toBe(3)
  })

  it('stops at the end date', () => {
    expect(reviewWeekElapsed(week, '2026-10-10', { startDate: '2026-09-01', endDate: '2026-09-29' })).toBe(2)
  })

  it('a week before the start, or not yet reached, has none', () => {
    expect(reviewWeekElapsed(week, '2026-10-10', { startDate: '2026-10-05', endDate: '2026-12-31' })).toBe(0)
    expect(reviewWeekElapsed(week, '2026-09-27', span)).toBe(0)
  })
})

describe('the Review streak for a past week', () => {
  it('counts back from the week\'s end, not from today', () => {
    const done = (date: string) => ({ date, planSetAt: 1, checkinAt: 2, dontsBroken: [], summary: { top3: [], tasksTotal: 1, privateCount: 0 } })
    const rows = ['2026-10-02', '2026-10-03', '2026-10-04'].map(done)
    // From the week's end the streak is three; from a later today with nothing logged it would be 0.
    expect(jointStreak(rows, rows, '2026-10-04', '2026-10-01')).toBe(3)
    expect(jointStreak(rows, rows, '2026-10-20', '2026-10-01')).toBe(0)
  })
})

describe('memberSeason', () => {
  const dates = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05']
  const full = (date: string, deep = 0) => ({ date, planSetAt: 1, summary: { top3: [], tasksTotal: 2, privateCount: 0, deepWorkMinutes: deep } })
  /** Both acts, no task: what the old rules scored as a full day. */
  const stamped = (date: string, deep = 0) => ({ date, planSetAt: 1, checkinAt: 2, summary: { top3: [], tasksTotal: 0, privateCount: 0, deepWorkMinutes: deep } })

  it('counts full days, reached days and deep work up to today', () => {
    const rows = [full('2026-10-01', 60), stamped('2026-10-02'), full('2026-10-03', 30), full('2026-10-05', 999)]
    expect(memberSeason(rows, dates, '2026-10-04')).toEqual({ fullDays: 2, pastDays: 4, streak: 1, deepMinutes: 90 })
  })

  it('a locked plan with a task is a full day without a check-in; a day stamped on an empty list is not', () => {
    expect(memberSeason([full('2026-10-01'), full('2026-10-02')], dates, '2026-10-02')).toMatchObject({ fullDays: 2, streak: 2 })
    expect(memberSeason([stamped('2026-10-01'), stamped('2026-10-02')], dates, '2026-10-02')).toMatchObject({ fullDays: 0, streak: 0 })
  })

  it('the streak skips an unfinished today and stops at a gap', () => {
    const rows = [full('2026-10-01'), full('2026-10-03'), full('2026-10-04')]
    expect(memberSeason(rows, dates, '2026-10-05').streak).toBe(2)
    expect(memberSeason([...rows, full('2026-10-05')], dates, '2026-10-05').streak).toBe(3)
  })

  it('a season not yet started has nothing', () => {
    expect(memberSeason([], dates, '2026-09-30')).toEqual({ fullDays: 0, pastDays: 0, streak: 0, deepMinutes: 0 })
  })
})

describe('seasonWeeks', () => {
  it('pads to Monday-first weeks', () => {
    // 1 Oct 2026 is a Thursday.
    const weeks = seasonWeeks(challengeDates({ startDate: '2026-10-01', endDate: '2026-10-11' }))
    expect(weeks).toHaveLength(2)
    expect(weeks[0]).toEqual([null, null, null, '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'])
    expect(weeks[1]).toEqual(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11'])
  })

  it('pads the last week and handles an empty span', () => {
    const weeks = seasonWeeks(['2026-10-05', '2026-10-06'])
    expect(weeks).toEqual([['2026-10-05', '2026-10-06', null, null, null, null, null]])
    expect(seasonWeeks([])).toEqual([])
  })
})
