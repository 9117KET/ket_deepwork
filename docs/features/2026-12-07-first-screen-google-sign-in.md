# F1. First screen, Google sign-in, password reset

Tier: Feature (auth flag raises it; `/secure` flags: auth, public endpoint, email sending).
Plan: `docs/00-orchestration/runs/2026-12-07-esdras-feedback/01_PLAN.md` (launch item L1).

## Brief

**Who:** the eight people who open the challenge link from the video, and every later visitor.

**Today:** a visitor who is not signed in sees `LoginForm` ("Sign in to sync your planner across
devices, or continue as a guest."), email and password only, and a "Continue as guest" button
of equal weight. There is no landing page (removed in the minimal rewrite). A forgotten password
cannot be recovered. Email addresses are never verified (baseline S8).

**Change:**
1. The first screen says in one or two lines what Deepblock is, then offers **Continue with
   Google** first, email and password second, and a quiet "Try without an account" link.
2. Google sign-in through Convex Auth's Google provider (identity scopes only: openid, email,
   profile; separate from the Calendar connection, which keeps its own consent).
3. **Forgot password:** an emailed 8-digit code, then a new password.
4. The challenge join page uses the same form, so an invitee can join with Google and come
   straight back to the invite (the token already survives sign-up in sessionStorage).

**Out:** email verification at sign-up (S8 stays partly open; reset covers the lock-out),
Apple sign-in, a marketing page.

## Acceptance criteria

1. A first-time visitor to `/` sees the welcome line, "Continue with Google", the email form and
   "Try without an account"; nothing of the planner shows until they choose.
2. "Continue with Google" returns them signed in to `/` (or to `/challenge/join?invite=…` when
   they came from an invite, and the join completes).
3. "Forgot password?" sends a code to that address; entering the code and a new password signs
   them in, and the old password no longer works.
4. A reset request for an address with no account shows the same "If an account exists, a code
   is on its way" message (no account enumeration) and sends nothing.
5. Someone who already has a password account and taps Google with the same address (Google
   has verified it) lands in **their existing account**, not a second empty one. Their old
   password stops working and every other open session of that account ends; "Forgot
   password?" gives them a password again. *(Changed during build, 7 Dec: the approved design
   refused this case with a sentence, but Convex Auth's OAuth callback turns any refusal into a
   bare redirect with no message, so the person would only see Google "not work". Joining and
   switching off the password gives the real owner their data and still locks out anyone who
   registered the address first. Owner to confirm at the PR.)*
   **Refusals:** an address Google has not verified joins nobody; two unverified users with the
   address are ambiguous and nothing is joined or switched off; an account stored with capitals
   before 29 Nov is not found (known limit, it gets a new user).
6. **Refusal:** a wrong or expired reset code changes nothing and says so; codes expire after
   15 minutes; after 10 wrong codes in an hour (Convex Auth's limit) the address must wait.
7. "Try without an account" still opens the planner as a guest (every guest e2e test keeps
   passing).
8. Works at 280px, at 390px, sideways, and on a desktop; 44px targets; keyboard path complete.

## Design

**Stack and fit (versions read from `node_modules`):** `@convex-dev/auth` 0.0.92. Add
`Google` from `@auth/core/providers/google` to `convex/auth.ts` beside `Password`. Password gets
`reset: <email provider>`; the provider's `sendVerificationRequest(params, ctx)` schedules the
existing Gmail SMTP sender (`convex/email.ts`, `"use node"`) through the action context, so no
new email service. `EMAIL_DELIVERY=off` on dev still turns sends into a log line, and the code is
logged on dev only.

**Linking (the security decision):** keep the library default (link only to verified emails).
Add the check in `convexAuth({ callbacks: { createOrUpdateUser } })` (the only hook with
database access; the build first confirms in the 0.0.92 source that it can reproduce the
default behaviour for Password and reset): for Google, if a user with that email exists and has
no `emailVerificationTime`, refuse with the sentence in criterion 5. Reason: an
unverified password account may have been made by someone else with your address; merging would
let them keep a password into your account (pre-account hijacking).

**UI:** `src/components/auth/LoginForm.tsx` gains the Google button, the welcome copy (passed in
by `PlannerPage`; the challenge and journal pages keep their own titles) and a "Forgot password?"
step. Copy follows `frontend-design` writing rules; reviewed with `apple-design` and
`web-design-guidelines`.

**Config the owner must do (cannot be done from code):** in Google Cloud, add the Convex
callback `https://<deployment>.convex.site/api/auth/callback/google` to the OAuth client (dev
and prod), set `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` on both Convex deployments (the same
client as the calendar may be reused), and publish the consent screen.

**Failure:** Google cancelled or denied → back on the first screen with "Google sign-in was
cancelled." Email send fails → "We couldn't send the code. Try again in a minute." (the request
is not counted against the limit).

**Security block (`/secure`):**
| Flag | Abuse case | Server-side control |
|---|---|---|
| Auth | Pre-registered password account hijacks a Google user | Refuse link to an unverified account (criterion 5); test |
| Auth | Reset code guessed | 8-digit code, 15 min expiry, attempts capped by Convex Auth's rate limit; test |
| Public endpoint | Account enumeration through reset | Same reply whether or not the account exists; test |
| Email | Reset used to spam an inbox | At most 3 reset emails per address per hour; test |
| Email | A script asks for a code for every account and uses up the Gmail daily limit the challenge reminders share | At most 100 reset emails an hour across the site, only for addresses with an account; test |
| Auth | Google user later signs up with a password under the same address | Refused with a sentence; test |
| OAuth | Open redirect after Google | Convex Auth `redirectTo` limited to `SITE_URL` paths (library check, verified in test) |

Never reaches the client: reset codes, Google tokens, whether an address has an account.

**Rollback:** revert the PR and redeploy the previous backend. No data shape change; users
created through Google stay valid but cannot sign in until it is redeployed.

## Test plan

- Unit: the welcome/first-screen states, the reset form validation.
- Convex (`convex-test`): reset request for a known and an unknown address (same reply, one
  send), code wrong/expired/right, rate limit, Google profile refused for an unverified password
  account and accepted for a verified one.
- E2E (guest-only seeding): first screen content, "Try without an account" path, Forgot password
  form and its errors, the Google button's href points at the Convex auth route. The real Google
  round trip is checked by hand on dev with the owner's account.

## Evidence

Built on branch `feat/f1-first-screen-google-signin` (worktree `.claude/worktrees/esdras-plan`,
from `main` 1d3472c), 7 Dec 2026.

| Check | Result |
|---|---|
| `npx tsc -b`, `npx tsc -p convex --noEmit` | clean |
| `npx eslint .` | clean |
| `npx vitest run` (unit) | 605 passed |
| `npm run test:convex` | 370 passed (27 files), `convex/authAccounts.test.ts` 18 of them |
| `npx vite build` | built |
| `e2e/first-screen.spec.ts` (port 5199) | 7 passed: welcome and order, guest path survives reload, sign-up length, forgot-password steps and same reply, keyboard order, 280px and 390px with 44px targets |
| Full e2e, `--retries=0`, port 5199, against dev with these functions pushed | 276 passed, 1 failed: `calendar-sync.spec.ts:154` asserts `localhost:5173` (known; fails on any private port). Its sign-up helper was updated for the new button names and signs in |
| Browser look | screenshots at 390px and 1280px, first screen and code step; info line moved above the code field after review |
| Dev backend | functions pushed to `knowing-gopher-377` (`npx convex dev --once`), 7 Dec |

**`/code-review` (medium) and what was done.** Four important findings, all fixed with tests:
1. A request over the cap still cancelled the code already sent (the library saves the new code
   before `sendVerificationRequest`). Fixed: `gateResetRequest` decides before Convex Auth runs;
   test "a 4th request … the last code still works".
2. A site-wide cap of 30 could be filled by a few throwaway accounts. Fixed: raised to 100, only
   addresses with an account are recorded, and a refusal is a sentence instead of a silent
   "code on its way".
3. A new password set by reset was stored untrimmed while sign-in trims. Fixed in `LoginForm`.
4. Google first, then a password sign-up with the same address made a second user. Fixed:
   refused with "This address already has an account through Google"; test.
Smaller ones fixed: real send failures now say so; the unreachable "too many codes" branch
removed; the form recovers after Back from Google (`pageshow`); `@auth/core` declared in
`package.json`; env vars and deploy order in `CLAUDE.md` and `docs/DEPLOYMENT.md`.

**`/secure` feature check.** Flags: 1 (new table `passwordResetSends`, server-only, no public
reader), 6 (login, password reset, session), 9 (email), 10 (new env `AUTH_GOOGLE_ID`,
`AUTH_GOOGLE_SECRET`, set in Convex only, never in the client), 14 (OAuth redirect: the
library's default callback limits `redirectTo` to `SITE_URL` paths). Abuse cases and controls in
the table above, each with a test except the redirect (library code, read in
`@convex-dev/auth/dist/server/implementation/redirects.js`). Findings:
- **Low, pre-existing:** a direct caller of `auth:signIn` can tell whether an address has an
  account (reset, sign-up and sign-in error differently). The screen never says; the API does.
  Same as before this change.
- **Low:** the dev deployment logs reset codes while `EMAIL_DELIVERY=off`. Prod has delivery on.
- No secrets in the diff. No Critical or High open.

- **Medium, accepted for now (owner to confirm):** someone with 34+ throwaway accounts can fill
  the site-wide reset cap for an hour; resets then say "try again in an hour". Raising the cap
  costs Gmail quota shared with reminders; a real fix is a transactional mail provider.

Not run yet: the real Google round trip and a delivered reset email on a deployed backend (need
`AUTH_GOOGLE_*` on dev and the Convex callback URL in Google Cloud); the apple-design pass
(the screen keeps the existing tokens and components).

## Done

- [ ] Design approved
- [ ] Built, tests green, browser pass, `/secure`, `/code-review`
- [ ] PR merged on the owner's yes; backend deployed by the owner; live check
