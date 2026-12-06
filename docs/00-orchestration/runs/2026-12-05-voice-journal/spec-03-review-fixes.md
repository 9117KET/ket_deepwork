# Spec 03: fixes from the security review of the merged diff

## Goal

Close the one Medium finding and three small ones from the security review of the merged voice
journal, in the integration tree, without changing anything else.

## Where

Work directly in `C:\Users\kinlo\code\personal\ket_deepwork\.claude\worktrees\voice-journal`
(branch `feat/voice-journal`; both halves are applied and staged, nothing is committed). No new
worktree. `node_modules` is linked and `.env` is present.

## Inputs

- `02_COMMON.md` (hard rules, commands, traps) and `02_CONTRACT.md` in this folder.
- `convex/journal.ts`, `convex/journalInternal.ts`, `convex/_shared/journalRules.ts`,
  `convex/journal.test.ts`, `convex/_generated/ai/guidelines.md`.
- `src/pages/PrivacyPage.tsx`, `CLAUDE.md` (sections "Voice journal" and "Security"),
  `docs/DEPLOYMENT.md`.
- `secure` (`~/.claude/skills/secure/SKILL.md`): rows 7 (quotas), 9 (paid calls), 13 (privacy copy).

## Deliverables and acceptance criteria

1. **The allowance cannot be dodged by claiming a short length.** Today `createVoiceEntry`
   reserves the device's claimed `durationSec`, so a file that claims 1 s but holds minutes of
   audio passes the daily check many times before the transcriber reports the real length.
   Required: the seconds reserved for an entry are never less than a floor derived from the
   file's size, and the same floor applies wherever seconds are reserved again
   (`retryTranscription`). Put the rule in `journalRules.ts` as a pure function with unit tests.
   Choose the bytes-per-second constant so that a real recording is never over-reserved by the
   floor: measured files are 2,159,915 bytes for 599.88 s (Chrome WebM/Opus, 32 kbps asked) and
   2,262,709 bytes for 600 s (AAC), and Chromium's MP4 ran near 89 kbps; a floor based on a
   generous 128 kbps (16,000 bytes per second) meets that. State the constant's reasoning in a
   comment.
   Tests: a file of 4 MB claiming 1 s reserves at least the floor; five such uploads in a row stop
   being transcribed once the day's usage reaches the allowance (the later ones are `held`, and
   `fetch` is not called for them); a normal 2.2 MB, 600 s recording reserves 600.
2. **In-flight entries are bounded.** At most `MAX_TRANSCRIBING_ENTRIES` (5) of one account's
   entries may be `transcribing` at once. A new upload past that is kept, `held` with
   `heldReason: "allowance"` (no schema change), nothing is sent, and "Try again" moves it on
   later as for any held entry. Read through the existing `by_user_and_status` index with a
   bounded `.take`. Test it.
3. **Manual retries are stated truthfully.** No code change: in `CLAUDE.md` › Security, say that a
   manual retry on the same UTC day does not reserve the seconds again, that this is bounded by
   the three-a-day cap, and why it is accepted.
4. **Privacy page says what happens on a shared device.** In section 4 of
   `src/pages/PrivacyPage.tsx`, after "On your device first", add one plain sentence: a recording
   that has not uploaded yet stays in this browser's storage after you sign out, is not shown to
   or sent by any other account, and uploads the next time you sign in on this device. Do not
   touch section 6 (the account-deletion sentence is older than this feature and is being raised
   with the owner separately).
5. **Deployment note.** In `docs/DEPLOYMENT.md`, in the journal's setup steps, add: sign up the
   listed address on a deployment **before** putting it in `JOURNAL_EMAILS` there, because
   sign-up does not verify email, so whoever registers a listed address first gets the journal.

## Constraints

- Hard rules of `02_COMMON.md`: no commit, push, deploy, deployment call, new dependency or real
  network call. Edit with Edit/Write.
- Additive only. No change to the contract's function names, arguments or `EntryView`.
- Do not touch client files other than `PrivacyPage.tsx`.
- A Playwright run may be using port 5198 from this tree and a dev server port 5181 from another;
  do not start either, and do not run Playwright.

## Verification to run

`npm run lint`; `npx tsc -b`; `npx tsc -p convex/tsconfig.json --noEmit`; `npm test`;
`npm run test:convex` (twice). Report counts.

## Report

Your final message, in the REPORT template: files changed, each criterion with its test name,
commands and counts, anything unsure.

## Time box

One round. Small.
