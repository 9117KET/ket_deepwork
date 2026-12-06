# Common: setup and rules for both builders

## Paths

- Main tree: `C:\Users\kinlo\code\personal\ket_deepwork`. It sits on an **old** branch
  (`cae99e5`, 7 Nov) with someone's uncommitted work. Never edit it and never read source from
  it: its `src/` and `convex/` are a month stale.
- Run folder (absolute, because your worktree does not hold it):
  `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\voice-journal\docs\00-orchestration\runs\2026-12-05-voice-journal\`
- Feature record (the approved design):
  `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\voice-journal\docs\features\2026-12-05-voice-journal.md`

## First steps in your worktree

1. `git log -1 --format=%h`. It must be `6fedde7`. If it is anything else, run
   `git fetch origin` and `git reset --hard origin/main` (your worktree is new and holds nothing
   of yours yet), and say so in your report.
2. Dependencies: `package.json` and the lock are the same on `origin/main` as in the main tree,
   so link instead of installing. In PowerShell:
   `New-Item -ItemType Junction -Path node_modules -Target C:\Users\kinlo\code\personal\ket_deepwork\node_modules`
   (`cmd /c mklink /J` fails in Git Bash). Never run `npm install` or `npm ci` at any root.
   If a suite fails in a way that smells of the junction, say so; do not install.
3. Copy `C:\Users\kinlo\code\personal\ket_deepwork\.env` into your worktree root (it is
   gitignored and holds only `VITE_CONVEX_URL`). Without it `npm test` and the Vite app fail with
   "Provided address was not an absolute URL".
4. Read the project `CLAUDE.md` in **your worktree** (not the main tree's), then
   `convex/_generated/ai/guidelines.md` if you touch `convex/`.

## Commands

- `npm run lint`, `npm test`, `npm run test:convex`.
- Build on Windows: `npx tsc -b` then `npx vite build`, as two commands (PowerShell 5 rejects `&&`).
- Vitest picks up other worktrees' tests if run from the main tree. Run it only from your own
  worktree root.
- Playwright: port 5173 is held by a stale server and `playwright.config.ts` would reuse it.
  Write a scratch config **outside the repo** (your scratchpad) that copies
  `playwright.config.ts` but starts Vite on a private port (spec 02: 5197) with
  `reuseExistingServer: false`, and run with `--config <that file> --retries=0`.
  Full-page screenshots drop touch emulation; phone shots are viewport shots.

## Hard rules

- No commit, no push, no pull request, no deploy. No `npx convex dev`, `npx convex deploy`,
  `npx convex env`, `npx convex run`: nothing that talks to a Convex deployment.
- No new npm dependency. If you believe one is needed, stop and say why.
- No real network call to Cloudflare. Tests mock `fetch`.
- Never print, log or write a secret. You have none and need none.
- Journal text, audio and the provider's response body are never logged, in code or in tests'
  console output.
- Stay inside the files your column of `02_CONTRACT.md` gives you. If you must touch another
  file, do the smallest thing and list it in the report.
- A test that is wrong is fixed and named in the report; a test is never weakened or skipped to
  get to green.
- Edit prose and code with the Edit and Write tools, not `sed` or heredocs.
- Interface copy: sentence case, buttons say what happens, no exclamation marks. Refusals are
  sentences.

## Project traps (from earlier runs)

- Tests find the undo toast with `getByRole('status')`. Never add another `role="status"` on
  Today; use `aria-live="polite"` on a plain element.
- Anything that makes the phone header taller pushes the last row under the tab bar and breaks
  `e2e/touch-reorder.spec.ts`.
- A width check at 280px must wait for `document.fonts.ready`.
- Sheets are `z-[80]`, the toast dock `z-70`, the tab bar `z-[60]`.
- On a coarse pointer inputs are 16px and at least 44px tall; every tappable control is 44px
  (`.touch-target`).

## Your report

Your final message is the report (you cannot write into the run folder). Use
`C:\Users\kinlo\.claude\skills\orchestrate\templates\REPORT.md`. It must include: the path of
your worktree; every file added or changed; each acceptance criterion with its evidence (test
name, or command and output counts); the exact commands you ran and their results; every
`/secure` check id the spec names, as pass with evidence, finding, or "not run" with the reason;
contract gaps; anything you were unsure of.
