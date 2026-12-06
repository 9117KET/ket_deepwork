# Plan: voice journal, slice 1

Record: `docs/features/2026-12-05-voice-journal.md`. Integration tree: the worktree
`.claude/worktrees/voice-journal`, branch `feat/voice-journal`, from `origin/main` at `6fedde7`.

## Workstreams

| # | Workstream | Depends on | Worktree | Agent |
|---|---|---|---|---|
| 01 | Backend: tables, access rule, journal functions, upload, allowance, transcription action, tests; `CLAUDE.md`, `.env.example`, `DEPLOYMENT.md` | contract | yes | `a8fd1fd6942d40f2a`, worktree `.claude/worktrees/agent-a8fd1fd6942d40f2a` |
| 02 | Client: modes, recorder, outbox, service, recorder sheet, mic button, `/journal`, export, privacy page, guest e2e | contract | yes | `ab2b0571f95bb16d9` |

Both run in parallel against `02_CONTRACT.md`. Shared rules and setup: `02_COMMON.md`.

## Scouts

Three scouts ran before the design (free speech-to-text options; journaling methods; Cloudflare,
Convex and iPhone docs). Their findings are folded into the record under "Docs read", the modes
table and "Step 0 results"; they are not filed again here. A Mode B scout checks each builder's
output before the review.

## Out

Classification, titles, search, speaking pace, the habit tick (slice 2). Tab consolidation
(slice 3). Anything that needs the owner's yes: commit, push, deploy, env vars on a deployment.

## Integration

Builders return a patch description; the supervisor applies each worktree's diff into the
integration tree (`git apply --3way`, `git add -A` after each), switches the client service from
function references to the generated `api`, then runs every suite there.
