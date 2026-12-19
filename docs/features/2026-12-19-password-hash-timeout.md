# Password sign-in times out: hash with PBKDF2

Status: verify. Tier: Patch by size, Feature for security (`/secure` row 6, passwords).
Branch: `fix/password-hash-timeout`. Owner approved the design on 2026-12-19 ("yes build the password fix").

## Brief

- **Problem.** On the dev deployment, every email sign-up and sign-in failed on 19 Dec 2026.
  `auth:store` (`createAccountFromCredentials`, `retrieveAccountWithCredentials`) stopped with
  "Function execution timed out (maximum duration: 1s)". Production runs the same code and is
  unverified (no password sign-in in its logs that day).
- **Cause, measured** (a temporary internal action on dev, since deleted):

  | Work | Local Node | Convex dev runtime |
  |---|---|---|
  | lucia `Scrypt().hash` (the library default) | 82 ms | 14,481 ms |
  | lucia `Scrypt().verify` | | 14,465 ms |
  | Plain JS loop, 50M steps | 286 ms | 2,977 ms |
  | WebCrypto PBKDF2-SHA256, 600k iterations | | 77 ms |

  Convex Auth 0.0.92 hashes and checks the password inside a mutation (1 s limit). The runtime
  runs plain JavaScript about 10 times slower than Node, and pure-JS Scrypt far slower still.
  Why it worked on 18 Dec is not known; the change is on Convex's side.
- **Acceptance criteria.**
  - A new account signs up and signs in on the dev deployment through the real `auth:store`.
  - An account with an old Scrypt hash still signs in with its password, and is re-hashed.
  - A wrong password changes nothing and is counted toward the library's lockout.
  - While locked out, even the right old password neither signs in nor is re-hashed.
  - A Google-claimed account (`DISABLED_PASSWORD_SECRET`) never signs in by password.
  - Reset by code keeps working and stores the new password with PBKDF2.

## Design

- `convex/_shared/passwordHash.ts`: `hashPassword` (PBKDF2-SHA256, 600,000 iterations,
  OWASP's figure; 16-byte random salt; NFKC like lucia) stored as
  `pbkdf2_sha256$<iterations>$<salt b64>$<hash b64>`; `verifyPassword` compares in constant
  time and refuses any other form; `isLegacyScryptHash`. Wired as the Password provider's
  `crypto` option in `convex/auth.ts`, so sign-up, sign-in and reset all use it.
- Old hashes: in the sign-in action (the wrapped `authorize`), look the account up without a
  secret. If it holds a lucia Scrypt hash, reserve one attempt in one transaction
  (`passwordUpgrade.reserveLegacyAttempt`, the library's 10-an-hour rule on the same row; none left
  means no check), then check it with Node's native scrypt
  (`passwordLegacy.verifyLegacyScrypt`, internal, about 80 ms). On a match, re-hash with
  `modifyAccountCredentials`. Then the library's own check runs as before: it sees PBKDF2 and
  passes, or sees the old hash, refuses it and counts the failure; `refundLegacyAttempt` then gives
  back the double count, so a wrong guess costs one attempt.
- **Security block.** Flags: row 2 (two new internal functions, no public ones), row 6
  (password hashing and sign-in). Abuse cases and controls:
  - A locked-out attacker guesses through the old-hash path and times the answers: refused,
    the path is skipped while locked out (test).
  - A caller calls the scrypt check directly: it is an internal action.
  - The disabled marker or a malformed hash signs someone in: both verifiers refuse
    anything not in their exact format (tests).
  - A huge iteration count in a stored hash: capped at 2,000,000; stored hashes are server-only.
- **Rollback.** Revert the commit and redeploy the backend. Accounts already re-hashed to
  PBKDF2 would then fail lucia's check: those users would need "Forgot password?". So a
  rollback is safe only before many users have signed in; prefer a forward fix.

## Test plan and evidence (2026-12-19)

| Layer | Command | Result |
|---|---|---|
| Typecheck | `npx tsc -b` | clean |
| Lint | `npx eslint src convex` | clean |
| Unit | `npx vitest run` | 677 passed |
| Unit, hashing | `convex/_shared/passwordHash.test.ts` | 5 passed (in the backend run) |
| Backend integration | `npm run test:convex` | 389 passed, including 7 new sign-in tests in `authAccounts.test.ts` (burst of parallel guesses, lockout, one count per wrong guess) |
| End-to-end, full | `npx playwright test` | 308 passed |
| End-to-end, real dev backend | `npx playwright test e2e/calendar-sync.spec.ts` | 7 passed; the 2 signed-in tests failed before the fix |
| Dev logs | `npx convex logs` | 13:42:08 lookup, `modifyAccount` (old test account re-hashed), sign-in; 13:42:11 `createAccountFromCredentials` and `signIn`; no time-outs |
| Secrets | grep on the diff | none |

## Security findings

| id | severity | check | where | what an attacker can do | fix | state |
|---|---|---|---|---|---|---|
| S1 | Medium | AU (lockout) | `auth.ts` old-hash path | parallel guesses on an unmigrated account all pass a "not locked" read before any failure is counted | atomic reservation `reserveLegacyAttempt`; burst test proves 6 parallel tries with 2 left get 2 | fixed |
| S2 | Low | AU (enumeration) | `auth.ts` | timing shows an account exists and is unmigrated or locked; existence timing leaked before this change, error text is the same | none | accepted as Low, not raised with owner yet |
| S3 | Low | MO10 | `auth.ts` | long passwords make each old-hash guess costlier | input over 256 characters skips the old-hash check | fixed |

Reviews: independent `ecc:security-reviewer` (no Critical or High); secrets grep on the diff (none).

## Release

Backend only (`npx convex deploy`, run by the owner), no client change. After deploy, one sign-up
with a new address on the live site, and one sign-in by an existing password account.
