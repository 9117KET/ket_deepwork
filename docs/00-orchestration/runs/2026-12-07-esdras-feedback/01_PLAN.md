# Plan: Esdras feedback and the first public challenge

Size: **Project**, delivered as eight Features in sequence. Each one gets its own record in
`docs/features/`, its own branch cut from `main`, its own tests (unit, Convex, e2e in a real
browser), a `/secure` check, and its own pull request. The next branch is cut only after the
previous PR has merged, because stacked PRs lost work here before (see #46/#47).

Every merge needs the owner's yes. Every prod backend deploy (`npx convex deploy`) is typed by
the owner. Dev keeps `EMAIL_DELIVERY=off`, and seeded challenges are ended after each test.

## What exists today (on `main` 1d3472c)

| Ask | Already there | Gap |
|---|---|---|
| Reminders without a challenge | Plan and check-in emails, but only for challenge members. A **solo** challenge sends them too | No personal daily reminder; no per-user timezone outside challenges; no opt-out |
| Timed tasks on the calendar | `ScheduleChip` → `ScheduleSheet` → `scheduleTask` writes a real event with a length and a 10-minute reminder. Every task also mirrors to Google Tasks (untimed, which is what Esdras saw) | The timed path is easy to miss, and it needs a Google connection. Why Esdras never used it is not known yet |
| One priority list | Top 3 (`mustDo`) and one "Tasks" list (`highPriority`). `mediumPriority` and `lowPriority` exist in the data but are unused | Two separate blocks; no Medium or Low |
| Points and day score | `computeDayCompletion`: minutes done over minutes planned, every task weighted the same | No weight by priority |
| Day rating, Review density, wrapped | Review shows the week's worked time and habits | No day grade, no heat map, no wrapped |
| Habits checked daily | Habit list with ticks, streaks, "never miss twice", Habits tab on the phone | Nothing asks you; the challenge check-in does not show habits |
| Recurring tasks | None (only the old side-quest model in types) | New |
| First screen and Google sign-in | No landing page (removed). A first-time visitor lands on the planner as a guest. Sign-in is email and password only | No welcome line, no Google sign-in, no password reset |
| Public challenge of eight | Groups up to 8, invite link, everyone's tasks visible, nudges, warning, a quiet member in a group of 3+ is dropped alone | The rule is warn after 3 missed days, drop on the 4th; you described warn after 1, drop after 3 |

## Owner's decisions (7 Dec 2026)

- Video and challenge link **within one week**.
- Inactivity: **warn after 1 missed day, drop after 3** in a row (that member only).
- Priority list: **movable labels**; new tasks go to High, drag past a label to change it.
- Guest mode: **sign-up first**, with a quiet "Try without an account" link.

## Before launch (this week), in this order

- **L1. F1** first screen, Google sign-in, password reset.
- **L2. Inactivity rule** warn 1 / drop 3 (Patch-sized backend rule change plus email copy;
  backend-first deploy).
- **L3. F2** one priority list (the eight people meet it on day one; changing Today mid-season
  is worse than shipping it now).
- **L4. Launch rehearsal** with 2-3 accounts on dev, consent screen, spam check, privacy page.

F3-F8 follow after launch, in the order below.

## The sequence

Order is set by the launch: things the eight people hit on day one come first.

1. **F1. First screen and Google sign-in.** A short welcome line about what Deepblock is, then
   sign up. "Continue with Google" beside email and password. Password reset. Before building:
   check how Convex Auth links a Google login to an existing password account with the same
   email, since emails are not verified today (a possible account takeover; it blocks release
   until settled).
2. **F2. One priority list.** One block. Positions 1-3 are the Top 3; thin text labels
   ("High", "Medium", "Low") divide the rest. Dragging a task across a label changes its
   priority. Stored in the existing `sectionId` values, so no data migration, the challenge
   summary keeps working, and old days still show. Scheduling stays on every row.
3. **F3. Day score.** Points per task from its place and its length (default weights below),
   a pure function over data that already exists, so every past day gets a score without a
   backend change. The day reads as Great / Good / Low / Off. It replaces the day gauge's
   meaning or sits beside it (decided in F3's design).
4. **F4. Daily check-in for everyone, with habits.** One evening check-in on Today: tick each
   habit kept or not, and the day's grade is shown. Inside a challenge, the challenge check-in
   sheet asks the same habit question. Gives habit kept/missed counts per habit.
5. **F5. Personal reminders.** Morning "plan your day" and evening "check in" emails for anyone
   signed in, judged on their own timezone, with an on/off switch and times in settings. One
   email per missed act, merged with challenge reminders so nobody gets two.
6. **F6. Recurring tasks.** Mark a task "every day" (and optionally chosen weekdays). It appears
   on each day you open, with an id built from the rule and the date so two devices never make
   a copy each. Fill-from-yesterday skips them; they still sync to Google Tasks and count in
   the day score like any task.
7. **F7. Calendar time, easier.** First find out why the timed path was missed (connection,
   discoverability, or the phone row). Then: set a time and length while adding a task, and
   show the time on the row. Builds on `scheduleTask`, nothing new on Google's side.
8. **F8. Review: density and wrapped.** A month heat map coloured by day score, a week
   overview, and a "wrapped" page for a week, a month and a challenge season: best day, tasks
   done, hours worked, longest streak, habits kept.

### Esdras's written follow-up (7 Dec), mapped onto the sequence

| His point | Where it lands | New in the plan |
|---|---|---|
| Tasks get time ranges so the calendar gives several reminders | F7 | **Several reminders per event** (e.g. 30 min before, 10 min before, at start), not one; time and length set while adding |
| Completed tasks must be selected when checking out | F4 | **The check-in asks which tasks you finished** and cannot be sent until each open task is marked done or not done |
| Tasks ticked as they are done, not at the end of the day | F3/F4 | Each tick stores **when** it happened (`completedAt`); the check-in shows what was already ticked live, and Review can show how much was ticked during the day |
| Goals redesigned with "desired habits" that copy into the daily list and the habit tracker tracks them | F4 + F6 merged | **A desired habit is a recurring task linked to a habit**: it appears in the day's list every day, and ticking the task ticks the habit (one act, two records). Challenge goals can be marked as a desired habit |
| Drag to rank by priority, day score from a formula weighing priority | F2 + F3 | none (already planned) |
| Weekly and monthly recaps | F8 | none |
| Check-out reminder emails outside a challenge | F5 | none |

Because of the merge, F6 (recurring tasks) moves before F4: F6 builds recurring tasks, then F4
adds the habit link and the check-in that asks about tasks and habits.

Focus stays as it is. One small link: the timer's "Working on" picks the highest unfinished
task by priority, and earned timer minutes count fully in the day score while hand-logged
minutes count as planned. Proposed inside F3, not a separate feature.

## Launch readiness (before the video goes out)

| Check | Why it matters for eight strangers |
|---|---|
| Google consent screen published | In Testing, only listed test users can connect a calendar, and connections drop every 7 days |
| "Unverified app" screen | Calendar and Tasks are sensitive scopes; people see a Google warning until the app is verified. Sign-in with Google alone (email, profile) does not need that |
| Password reset | Without it, anyone who forgets a password is locked out for the whole season |
| Email capacity and spam | All mail goes from your Gmail by SMTP (about 500 a day). Eight people at up to six reminders plus nudges is far below that, but the first emails may land in spam. A test send to a few outside inboxes before launch |
| Two-account pass, signed in | Never done end to end. A rehearsal with 2-3 accounts on dev before the video |
| Privacy page | Says what other members see (task titles) and that private tasks stay hidden |
| Open security items | S4 (OAuth state) and S8 (email verification) from `docs/SECURITY_BASELINE.md` |
| Convex free-tier budget | Eight daily users on the hot/cold sync is small, but check the usage page after the rehearsal |

## Default weights for F3 (proposal, change any of them)

Points for a done task = priority weight × length factor.

| Place | Weight |
|---|---|
| Top 3 | 3 |
| High | 2 |
| Medium | 1.5 |
| Low | 1 |

Length factor = hours, at least 0.5 (a task without a length counts as 30 minutes, as today).
Day score = points earned ÷ points planned. Great ≥ 80%, Good ≥ 50%, Low ≥ 20%, Off below.

## Out of this plan

Push notifications, a native app, payments, the voice journal's later slices.

## Process note

`/orchestrate` runs only under Fable; this session is Opus, so features are built one at a
time here under `/sdlc` and `/secure`, which also matches "one after the other".
