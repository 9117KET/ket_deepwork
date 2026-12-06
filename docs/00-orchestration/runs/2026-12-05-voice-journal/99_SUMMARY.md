# Summary: voice journal, slice 1 (run 2026-12-05)

Record: `docs/features/2026-12-05-voice-journal.md`. Everything is staged, uncommitted, in the
worktree `.claude/worktrees/voice-journal` on branch `feat/voice-journal` (from `origin/main`
`6fedde7`). Nothing was committed, pushed or deployed, and no deployment or Cloudflare setting
was changed by the build.

## Built and approved

| Spec | What | Rounds | Verdict |
|---|---|---|---|
| 01 backend | `journalEntries`, `journalUsage`; `convex/journal.ts` (8 public functions), `journalInternal.ts`, `journalTranscribe.ts` (Cloudflare Workers AI Whisper); access by `JOURNAL_EMAILS`; daily allowance, held entries, retries; docs | 3 | APPROVE (`review-01-round3.md`) |
| 02 client | recorder (`recordingSession.ts`), on-device outbox (IndexedDB), uploader, record sheet with five modes and prompts, mic button on Today, `/journal` (list, edit, delete, type, export), privacy section | 3 | APPROVE (`review-02-round3.md`) |
| 03 review fixes | size floor on reserved seconds, at most 5 entries transcribing at once, privacy and deployment notes | 1 | APPROVE (supervisor read the diff and re-ran the suites) |

Agents: 3 builders (Opus), 4 Mode B scout checks, 1 security reviewer on the merged diff.

## Evidence on the merged tree (final state)

| Command | Result |
|---|---|
| `npm run lint` | exit 0 |
| `npx tsc -b` | exit 0 |
| `npx tsc -p convex/tsconfig.json --noEmit` | exit 0 |
| `npm test` | 43 files, 605 passed |
| `npm run test:convex` | 352 tests. Six runs after spec 03: 4 all green, 2 with failures (1 and 3 tests), every failure in `challengeNudges.test.ts` or `challengeReopen.test.ts`. No journal test failed in any run |
| Same suite without the journal tests | 282 tests, four runs: 3 green, 1 with one failure. The flake is older than this change |
| `npx vite build` | main chunk 196.86 kB gzip (baseline 198.09) |
| Playwright, whole suite, port 5198, `--retries=0` (before spec 03, which touched one sentence of client copy) | 269 passed, 1 failed: `calendar-sync.spec.ts:154` expects port 5173 in the redirect address. Not re-run on 5173 |
| Dev-only code in `dist` | 0 files (builder's grep, round 3) |

Not run: any signed-in flow against a real backend; any real iPhone or Android device; the
Playwright suite after spec 03.

## Security

No Critical or High finding open. Recorded as Low and accepted for a one-account journal:

- A listed caller who knows a storage id no entry holds can cause its deletion.
- The upload's content type is the uploader's claim.
- A same-day manual retry does not reserve seconds again (capped at 3 a day per entry).
- Uploads never attached to an entry are not swept, including one stopped by the account check.
- Sign-up does not verify email: sign up the listed address on a deployment before listing it.
- Rows are readable by the project owner in the Convex dashboard; no encryption at rest.
  **Required before the journal is opened to anyone else.**

## Open

1. `challengeNudges` / `challengeReopen` fail intermittently under full-suite load ("scheduled
   function did not complete after 10000 timer pumps"). CI runs `npm run test:convex`, so a pull
   request can go red for this. Needs its own Patch.
2. An entry held by the five-at-once cap carries `heldReason: "allowance"`, so the client's line
   says the day's minutes are used when they may not be. A distinct reason needs a schema and
   contract change.
3. The privacy page's older sentence about account deletion "via cascading database rules" has no
   code behind it.
4. iPhone: file format and size from Safari, behaviour on screen lock, wake lock and Web Locks in
   a home-screen app. `TRANSCRIBE_MAX_BYTES` stays provisional until measured.
5. Round 3 of the client was not re-checked by a scout (round limit).
6. Worktrees `agent-a8fd1fd6942d40f2a` and `agent-ab2b0571f95bb16d9` and their branches remain;
   a dev server runs from the second on port 5181. Removing them needs the owner's yes.
7. `C:\Users\kinlo\.deepblock-step0.env` still holds the Cloudflare token; delete it once the dev
   backend is set up.

## Decisions needed from the owner

- Commit on `feat/voice-journal`; push and open a pull request into `main`.
- Dev backend: push the functions, set `JOURNAL_EMAILS`, `CLOUDFLARE_ACCOUNT_ID`,
  `CLOUDFLARE_AI_TOKEN` (the owner enters the token).
- A preview deployment for the iPhone check.
