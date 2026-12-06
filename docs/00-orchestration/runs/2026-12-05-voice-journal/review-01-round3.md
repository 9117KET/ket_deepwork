# Review 01, round 3: journal backend

**Verdict: APPROVE.** Applied to the integration tree as `patch-01.patch`.

## Rounds

| Round | Verdict | Why |
|---|---|---|
| 1 | FIX | The spec asked for "delete the file, then throw". A Convex mutation that throws commits nothing, so the delete was rolled back. Contract Amendment 1: the five file refusals are returned. The spec was wrong, not the builder. |
| 2 | FIX | Check 01 (`check-01-round2.md`): "Try again" on a failed entry reserved no seconds on the same UTC day, so one entry could be sent to the paid API without limit. Also asked for an overlapping-runs test, a missing-file retry test and doc wording. |
| 3 | APPROVE | Manual retries capped at 3 per entry per UTC day (`MAX_MANUAL_RETRIES_PER_DAY`, fields `manualRetryDay`, `manualRetries`). |

## What the supervisor read and ran

- Read in full: `convex/journal.ts`, `convex/journalInternal.ts`, `convex/journalTranscribe.ts`, the schema diff.
- `requireJournalUser` is the first statement of every public function but `access`; `ownEntry` answers the same sentence for a missing id and another user's id.
- The token and account id appear only in the fetch URL and header inside the `"use node"` action. Every `console.error` is a fixed string plus the entry id and at most an HTTP status.
- `toView` returns only the contract's fields.
- Re-ran in the builder's worktree after round 3: `npx tsc -p convex/tsconfig.json --noEmit` clean; `npm run test:convex` three times: 340 passed and 3 failed once, then 343 passed twice; the journal files alone 61 passed. The failing run was not captured by name. The checker saw the same pattern in `challengeReopen.test.ts` ("with EMAIL_DELIVERY=off, nothing is sent"), a suite this change does not touch. Recorded as an existing flake to chase separately; not counted as green evidence for the journal.

## Open, accepted as Low

- F2: a listed caller who knows a storage id no entry holds can cause its deletion. Storage is used only by the journal and ids are unguessable.
- F3: the content type is the uploader's claim; nothing sniffs the bytes.
- F4: the allowance reserves the device's claimed length until the transcriber reports the real one.
- Uploads never attached to an entry are not swept.
- One counted retry starts a run of up to 3 automatic tries, so one entry can reach the provider at most 9 times a day by "Try again", plus 3 on creation.

All of these matter only once more than one account is on `JOURNAL_EMAILS`.
