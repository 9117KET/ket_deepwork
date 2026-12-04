# Redesign 2026: one shell, one row

Tier: Feature (UI only; no data shape, endpoint or route change).
Design source: the "Deepblock redesign 2026: one shell, one row" canvas. Approved by the owner on 4 Dec 2026.

## Brief

The planner looked like two apps: a sidebar and a bottom bar that both showed between 768 and 1023px, two task-row anatomies, ten type sizes, rows 1,270px wide on a large screen. The redesign keeps the colours and typefaces and fixes structure.

Acceptance criteria
1. Exactly one navigation shows at every size: bottom bar on a phone, icon rail on a short screen, sidebar from tablet up.
2. The rail keeps its links when a landscape notch insets it.
3. The day column never exceeds 720px; Focus and Habits sit in a rail beside it from `lg`.
4. No interface text is under 12px, and the timer numeral is Epilogue on every screen.
5. A task's progress is drawn under its title on every pointer.

Out of scope: any change to stored data, sync, the timer rules or the challenge backend.

## Security (`/secure`)

Flags raised: none. No table, endpoint, route, auth, secret, dependency or CI change. Guests now see the Challenges link in the sidebar; the page already refuses guests with a sign-in form (`e2e/challenge-guest.spec.ts`). Secret scan: GitGuardian on each pull request.

## Slices and evidence

| Slice | Pull request | Evidence |
|---|---|---|
| One navigation | #49, merged 4 Dec | lint, typecheck, unit 486; e2e 230 passed locally (one port-bound calendar test aside), CI green; seven sizes checked in a browser |
| Rail under a notch | #50, merged 4 Dec | `e2e/mobile-responsive.spec.ts` "the icon rail keeps its links when a landscape notch insets it"; before the fix a 47px inset left the links 0px wide |
| Today: column, strip, type floor, timer face | #51, merged 4 Dec | `e2e/redesign-today.spec.ts` (5 tests); full e2e run locally: every failure was a selector tied to the old markup (row parent, `p.font-mono`), updated here; the affected specs then passed 30 of 30. 24 uses of 9 to 11px text lifted to the 12px caption |
| Day gauge as 30-minute blocks; accessibility fixes | #52, merged | `e2e/redesign-today.spec.ts` gauge test; 79 navigation, panel, crawl and timer tests pass locally |
| Review: each day a row of 30-minute blocks on one scale, habits as block marks | #53 | `src/domain/blockStrip.test.ts` (9); `e2e/redesign-review.spec.ts` (7: fills, one scale, 280px to 1280px, past week) |
| Phone Habits: seven block marks and one note line per habit | #54 | `src/domain/habitWeek.test.ts` (`habitNote`); `e2e/mobile-redesign.spec.ts` Habits test; 61 phone tests pass locally |
| Challenge member row: planned time as eight blocks | #55 | `percentFills` unit tests; `e2e/challenge-guest.spec.ts` passes. Not seen in a browser: a guest cannot reach a member row |
| Phone Focus: the task's row of blocks under the countdown; the running screen fits one screen | this change | `liveProgressFills` unit tests (5); `e2e/mobile-redesign.spec.ts` Focus test (strip between countdown and controls, controls clear of the tab bar). Departs from the artboard: the ring, Exit focus, Discard and its keep-or-discard question stay |

`web-design-guidelines` ran on the changed files (4 Dec): 11 findings, none blocking. Fixed here: the phone bar is a `nav`, `MaterialIcon` is `aria-hidden`, the Top 3 hide-from-partner button shows on keyboard focus, the timer status is a `role="status"`. Open: no skip link; timer fields have no `name`; the Top 3 title is a clickable `span` with no keyboard path of its own; the timer bar animates width.

Not run: a real phone or tablet.

## Rollback

Each slice is one merge commit on `main`; revert that merge.
