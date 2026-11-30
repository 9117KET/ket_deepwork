# Security patch: sign-up email, admin match, one recipient, planner limits

Date: 2026-11-29 · Tier: Patch, handled as Feature for security (flags 2 and 6) · Branch:
`fix/security-signup-email-limits` (from `main`; ships before PR #41, the owner's choice on 2026-11-29) · Status: verify

## 1. Brief

Closes S1 (Critical), S2 (High) and S3 (High) of `docs/SECURITY_BASELINE.md` (audit of
`cae99e5`, 29 Nov 2026). The owner said: "Yes, fix all three first" (2026-11-29).

- **Rule:** a new account's email is exactly one address, trimmed and lower case. Admin is an
  exact match of the stored email against `ADMIN_EMAILS`. Mail is sent to exactly one address or
  not at all. One account can write at most 25 planner days a call, each a real date between 2020
  and two years ahead, each at most 100,000 characters of JSON; a settings write at most 250,000.
- **Out of scope:** email verification, a sign-up limit and a reset flow (S8); every other finding.
- **Who must not:** anyone signing up with a variant of the admin address must not be admin;
  nobody can make the app mail more than the one address on an account; no account can write
  unbounded planner data.

### Acceptance criteria

- [x] AC1: sign-up with a list of addresses, a display-name form, a leading space or capitals is
  refused and no user row is written.
- [x] AC2: signing in is unchanged for an account made with capitals before the rule.
- [x] AC3: an account whose stored email is a case or space variant of an `ADMIN_EMAILS` entry is
  not an admin; the exact lower-case one is.
- [x] AC4: `send()` refuses any `to` that is not one address; nothing reaches nodemailer.
- [x] AC5: `plannerDays.upsert` refuses an unreal or out-of-window date and an oversized day.
  `upsertMany` refuses more than 25 days outright, and otherwise skips each such day, stores the
  rest and returns the skipped dates, so one bad day can never stall a sync (a failed call keeps
  every pending flag on the client).
- [x] AC6: `userSettings.upsert` refuses an oversized write.

### Assumptions

- The owner's own account email is stored lower case, so the exact admin match keeps them admin.
  If it was made with capitals, admin is lost until `ADMIN_EMAILS` or the account is corrected.
  To check on the first deploy (dev first).
- No honest day is near 100,000 characters (110 days were about 610 KB in June 2026, so a day is
  about 5.5 KB). A refused write keeps its pending flag, so nothing is lost locally.
- The address rule refuses quotes and apostrophes (`o'brien@...`), which are legal but rare.
  Loosen it if a real person is refused.
- A skipped day stays in localStorage on the device that holds it and is not uploaded.
- An account already made with a multi-address "email" keeps existing; it can no longer be mailed.

## 2. Design

- **Fit:** two pure modules, `convex/_shared/emailAddress.ts` and `convex/_shared/plannerLimits.ts`;
  `convex/_shared/signUpProfile.ts` is the Password provider's `profile` hook (`@convex-dev/auth`
  0.0.92, `Password.js:56`: the hook runs before the flow split and its `email` is the account
  id). No schema change, no new dependency.
- **Client:** `AuthContext` sends sign-up emails trimmed and lower case; sign-in tries that form
  first and, on any failure, the typed form second (production redacts the library's errors, so
  the reason for a failure cannot be read); accounts made before the rule still open.
- **Deploy:** backend and client are compatible in either order. An old client signing up with
  capitals is told "Enter your email address in lower case." until the client ships.
- **Rollback:** revert the commit and redeploy the backend. No data is changed by the patch.

### Security (`/secure`)

Flags: 2 (changed functions `plannerDays.upsert`, `upsertMany`, `userSettings.upsert`, internal
`email.sendEmail`), 5 (admin check), 6 (sign-up), 9 (email send).

| Role | Resource.action | Before | After |
|---|---|---|---|
| Signed out | auth.signUp with a non-canonical or multi-address email | allow | deny |
| Signed in, email a variant of an admin's | admin list, admin delete | allow | deny |
| Signed in | plannerDays write beyond the limits | allow | deny |
| Server | email to a string that is not one address | sent | refused |

## 5. Evidence (run 2026-11-29, on the branch from `main`)

| Check | Command | Result |
|---|---|---|
| Failing test first | `vitest run convex/securityPatch.test.ts` before the fix | failed (modules missing) |
| Convex tests | `npm run test:convex` | 18 files, 211 tests passed (18 new) |
| Unit tests | `VITE_CONVEX_URL=https://ci-placeholder.invalid npm test` (as CI sets it) | 26 files, 401 tests passed |
| Typecheck | `npx tsc -b` | clean |
| Lint | `npm run lint` | clean |
| Build | `npx vite build` | built |
| Secrets scan | pattern grep on the diff | no match |

Read-only look at the deployments (2026-11-29, on the owner's yes; counts only, nothing written):

| | dev | prod |
|---|---|---|
| Accounts, all with one lower-case address | 24 of 24 | 3 of 3 |
| `ADMIN_EMAILS` entries with an exact account / with a variant account | none set | 1 of 1 / 0 |
| Planner days, largest (characters of JSON), limit 100,000 | 71, 7,653 | 252, 8,618 |
| Stored dates outside the window or not real | 0 | 0 |

So the exact admin match keeps the owner an admin, nobody has used a variant address, and no
stored day is near the limit.

Refusal tests: `convex/securityPatch.test.ts` (sign-up through the public `signIn` action, admin
variants, mail recipients, planner bounds, signed out) and `convex/_shared/emailAddress.test.ts`.

Not run, and why:
- End-to-end: the guest suite was not run locally; CI runs it on the pull request. A browser pass
  of sign-up and sign-in needs a dev backend with this code deployed, which is the owner's yes.
- Production state: whether every `ADMIN_EMAILS` address already has an account (an unclaimed
  one can still be registered by anyone, because email is not verified), and the largest stored
  day. Read-only checks, on the owner's yes.
- End-to-end in CI: `main`'s pipeline runs lint and build only until PR #41 adds the test steps.
- `/code-review` by a second reader: to run on the pull request.

Findings of this change: none open. Residual, recorded in the baseline: S8 (email not verified,
open sign-up), which still lets one person make many accounts within these limits.

## 7. Release

- Human approval to release:
- Order: `npx convex deploy` (dev first, sign in with the owner's account, check the admin link
  still shows), then production on the owner's yes, then merge.
