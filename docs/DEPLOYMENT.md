# Deployment setup & pending steps

_Last updated: 2026-10-11_

## Architecture

| Piece | Name / URL | Notes |
|---|---|---|
| **Live site** | https://ket-deepwork.vercel.app | Vercel project `kinlo-ets-projects/ket-deepwork`, auto-deploys on push to `main` |
| **Convex prod** | `nautical-wolf-453` → `https://nautical-wolf-453.convex.cloud` | Serves the live site. Deploy with `npx convex deploy` |
| **Convex dev** | `knowing-gopher-377` → `https://knowing-gopher-377.eu-west-1.convex.cloud` | Local development (`npx convex dev`). Also used by Vercel **Preview** builds |
| **Vercel env vars** | `VITE_CONVEX_URL`: Production → prod URL, Preview → dev URL | Set 2026-06-11. Client URL is baked in at build time — changing it requires a redeploy |

### Legacy deployments (do not reuse)

- **`deepblock.vercel.app`** — an old Vercel project on a **different Vercel account**
  serving a stale pre-Convex build. Not connected to this repo.
- **`dapper-crab-847.convex.cloud`** — old Convex deployment that the live site
  pointed at until 2026-06-11. Any data synced from the old live site lives there.

## ⏳ Pending next steps

1. ~~**Prod auth keys**~~ — done (2026-06-12). `nautical-wolf-453` now has
   `JWT_PRIVATE_KEY`, `JWKS`, and `SITE_URL=https://ket-deepwork.vercel.app`
   set, and sign-up/sign-in on the live site work end-to-end.

   Note: the `npx @convex-dev/auth --prod` CLI crashes on Windows when
   writing `JWT_PRIVATE_KEY` (it shells out via `cmd.exe` with a quoted
   multi-line value, which `cmd.exe` mangles). If this ever needs to be
   regenerated, generate the RS256 key pair manually (see
   `node_modules/@convex-dev/auth/dist/bin.cjs` `generateKeys()` for the
   exact format) and set both vars via
   `npx convex env set --prod --from-file <file>`, which handles quoting
   correctly.

   **2026-06-14 — dev deployment auth keys were corrupted & fixed.** Local
   `npm run dev` sign-in succeeded server-side but never authenticated the
   client (endless refresh loop, `isAuthenticated` stuck false). Root cause:
   the **dev** deployment's `JWKS` env var contained literal newlines/spaces
   inside the base64url modulus (same Windows `cmd.exe` mangling), so
   `…/.well-known/jwks.json` served invalid JSON and the backend could not
   verify JWT signatures. Fixed by regenerating an RS256 pair in the exact
   `generateKeys()` format — `JWT_PRIVATE_KEY` = PKCS8 PEM with newlines
   replaced by spaces (single line); `JWKS` = compact `JSON.stringify` — and
   setting **each var from a file**:
   ```bash
   # Do NOT pass these as CLI args on Windows — npx→cmd.exe strips the JSON
   # quotes and splits the PEM on spaces. Always use --from-file:
   npx convex env set JWKS --from-file jwks.txt
   npx convex env set JWT_PRIVATE_KEY --from-file jwtkey.txt
   ```
   Verify the fix: `curl …/.well-known/jwks.json | python -c 'import json,sys;json.load(sys.stdin)'`
   must parse, and the served modulus `n` must equal the public key derived
   from `JWT_PRIVATE_KEY`. (`SITE_URL` on dev is still the prod URL; harmless
   for password auth, but revisit if dev ever needs its own OAuth redirects.)

2. **Google Calendar on prod** — copy these env vars from the dev deployment to
   Production in the Convex dashboard:
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_ENCRYPTION_KEY_B64`.
   Also add the prod callback (`https://nautical-wolf-453.convex.site/...`,
   mirroring the dev entry) to the Google Cloud OAuth client's authorized
   redirect URIs.

3. **Challenge reminder emails** — the accountability challenge
   (`convex/challenges.ts`, `convex/reminders.ts`, cron in `convex/crons.ts`)
   sends reminders through Gmail SMTP, because there is no verified domain for
   a transactional provider yet. On **both** Convex deployments set:
   - `GMAIL_SMTP_USER` — the Gmail address every reminder is sent *from*
     (to its owner and to the partner alike; personal Gmail caps at 500
     recipients/day, far above two people).
   - `GMAIL_SMTP_APP_PASSWORD` — a 16-character app password. Needs 2-Step
     Verification on the Google account (Google Account → Security → App
     passwords). Set it with `--from-file` on Windows, as for the JWT keys.

   `SITE_URL` (already set) is what the email links to. Smoke-test before
   trusting the cron:
   ```bash
   npx convex run email:sendTestEmail '{"to":"you@example.com"}'          # dev
   npx convex run --prod email:sendTestEmail '{"to":"you@example.com"}'   # prod
   ```
   Then watch Logs → `challenge reminders` through one plan deadline (10:00
   local + up to 15 min) and one 21:30 check-in window. When a domain exists,
   swapping to Resend is a change to `send()` in `convex/email.ts` only.

   **Dev sends no mail.** The dev deployment runs the same cron with the same
   real Gmail account, so a seeded test challenge left active there emailed a
   real inbox every morning (October 2026). Dev has `EMAIL_DELIVERY=off`,
   which turns every send into a log line; unset it only while testing mail,
   and end test seasons afterwards with
   `npx convex run challengesInternal:endChallenge '{"challengeId":"..."}'`.
   Never set it on prod.

   **Admin list.** `ADMIN_EMAILS` is a comma-separated list of the emails
   that may read `/admin/challenges` (every challenge, its members, their
   emails and last activity; read-only). Case and spaces do not matter.
   Unset or empty means nobody is an admin. Set it on **both** deployments:
   ```bash
   npx convex env set ADMIN_EMAILS "you@example.com"          # dev
   npx convex env set --prod ADMIN_EMAILS "you@example.com"   # prod
   ```

   **Many challenges per user is a two-sided deploy.** The change that lets
   one person run several challenges at once changed the arg validators of
   `checkIn`, `nudgePartner`, `createInvite`, `updateMyCommitments`,
   `renameChallenge` and `leaveChallenge` (each now takes a `challengeId`),
   and the rebuilt client stops calling `myChallenge`, which is then removed.
   Deploy the backend first, then push: run `npx convex deploy`, then push
   `main`. In the minutes between, the old client's challenge page errors on
   those calls; nothing else is affected (planner sync does not touch these
   functions). All new schema fields are optional, so no migration runs.

   **Group challenges and reopening (11 Nov 2026) is a backend-first deploy.**
   Run `npx convex deploy` first; push the group client to `main` after. The
   live client is safe in between because the backend only adds: every
   existing argument is still accepted (`otherDates`, `otherToDates` and
   `memberKey` are optional), every existing return field keeps its name, type
   and meaning, and `partner` is still populated (it is `others[0]`), so the
   two-person client renders exactly as before. Two behaviours change under it
   by design: the creator leaving hands the challenge to the longest-standing
   member instead of ending it (the old client's leave sheet still says it ends
   for both until the new client ships), and a third person can now join with
   a fresh invite. All new schema fields are optional (`leftAt`, `leftReason`,
   `reopenedDate`, `reopenedAt`, `closedSpans`, `nudgesByMember`), so no
   migration runs, and no row is rewritten by the deploy.

4. **Reclaim `deepblock.vercel.app`** (optional) — log into the old Vercel
   account that owns it, delete that project (or detach the domain), then attach
   it to `ket-deepwork`:
   ```bash
   npx vercel domains add deepblock.vercel.app
   ```
   If done, update `SITE_URL` on Convex prod to the new domain.

5. ~~**Data migration note**~~ — corrected 2026-09-02. There is **no** blanket
   "uploads everything on first sync": the write path only sends days marked
   dirty by a local edit (that is what keeps read/write I/O bounded). Two things
   cover the rest:
   - the **reconcile** on hydration queues any day this device holds that the
     server has never received, draining in capped batches;
   - **`/restore`** re-uploads this device's entire localStorage in paced
     batches, for a deliberate bulk migration.

   Still sign in first from the device holding the most complete data. Old
   server-side data can be exported from `dapper-crab-847` /
   `knowing-gopher-377` via the Convex dashboard.

## Shipping the minimal rewrite (`feature/minimal-today`)

> **2026-10-11:** step 1 done (both exports verified: prod 194 planner days, 1
> trip, 1 finance doc) and step 2 pushed to dev. Steps 3–4 pending.

This branch changes **both sides**: the client calls `listEvents`,
`scheduleTask`, `unscheduleTask` and `logWorkBlock`, and the old
`syncFromGoogle` / `syncToGoogle` / travel / finance / sharing functions are
gone. Shipping one side without the other breaks the calendar on the live
site, so follow this order. Every step needs `npx convex login` first.

1. **Back up both deployments** (backups/ is git-ignored). Exports include the
   legacy `financialSettings`, `travelTrips` and `shareTokens` tables, which
   no code reads any more but which still hold your data:
   ```bash
   npx convex export --path backups/dev-before-minimal.zip
   npx convex export --prod --path backups/prod-before-minimal.zip
   ```
2. **Push the backend to dev** and try it with `npm run dev`: sign in, connect
   the calendar on `/calendar`, check Today lists events, schedule a task, run
   a short focus block and see it appear in the "Deepblock log" calendar.
   ```bash
   npx convex dev --once
   ```
   This also regenerates `convex/_generated/` — commit any difference.
3. **Ship prod together**: merge to `main` (Vercel deploys the client), then
   immediately:
   ```bash
   npx convex deploy
   ```
4. **Google OAuth client** (Google Cloud console → APIs & Services):
   - Authorized redirect URIs must include the *site* callback, which is what
     `buildRedirectUri` sends: `https://ket-deepwork.vercel.app/calendar/callback`
     (and `http://localhost:5173/calendar/callback` for dev).
   - OAuth consent screen → **Publish app** (Testing → In production). While
     in Testing, Google expires refresh tokens after 7 days and the calendar
     silently disconnects every week. Use
     `https://ket-deepwork.vercel.app/privacy` as the privacy policy URL; it
     describes exactly the calendar access the app uses. A personal app with
     the `calendar` scope shows an "unverified app" warning until Google
     verifies it — click through it for your own account.
   - **Enable the Google Tasks API** (APIs & Services → Library) in the same
     project. Task sync asks for the `tasks` scope; without the API enabled
     every call returns 403 and the planner reports "reconnect". Connections
     made before the scope was added show a *Reconnect for tasks* button on
     `/calendar` (and a line under Today's timeline) until the user reconnects
     once — `include_granted_scopes` keeps the calendar grant.
5. **Later, optional — retire the legacy tables.** Once the backups in step 1
   are confirmed readable, the three legacy tables can be emptied in the
   Convex dashboard and their definitions removed from `convex/schema.ts`.
   Not before: the schema comment there explains why.

## Shipping Google sign-in and password reset

Backend first, because the new client calls a `google` provider and a `reset`
flow the old backend does not have.

1. **Google Cloud** (APIs & Services → Credentials, the OAuth client already
   used for the calendar, or a new Web client): add the Convex callback for
   each deployment to *Authorized redirect URIs*:
   `<CONVEX_SITE_URL>/api/auth/callback/google`, where the deployment's own
   site URL may carry a region: dev is
   `https://knowing-gopher-377.eu-west-1.convex.site/api/auth/callback/google`,
   prod `https://nautical-wolf-453.convex.site/api/auth/callback/google`.
   Check with `npx convex env get CONVEX_SITE_URL [--prod]`; a missing region
   gives Google's `redirect_uri_mismatch`. All three are registered (9 Dec
   2026). The site callback for the calendar stays as it is.
2. **Convex env**, both deployments:
   ```bash
   npx convex env set AUTH_GOOGLE_ID <client id>
   npx convex env set AUTH_GOOGLE_SECRET <client secret>
   npx convex env set --prod AUTH_GOOGLE_ID <client id>
   npx convex env set --prod AUTH_GOOGLE_SECRET <client secret>
   ```
   `SITE_URL` must be the site origin on each (Google returns there).
3. **Consent screen**: sign-in asks only for name, email and picture, which
   needs no Google verification; the app must be *In production* for people
   outside the test-user list.
4. `npx convex deploy` from the merged commit, then merge (Vercel ships the
   client). Check on the live site: "Continue with Google" returns signed in;
   "Forgot password?" mails a code (prod has email delivery on).

Rollback: revert the merge and redeploy the previous backend. Users made
through Google stay in the table and can sign in again once it is back.

## Shipping the voice journal

The journal (`convex/journal.ts`, `journalInternal.ts`, `journalTranscribe.ts`)
adds two tables and new functions and changes nothing that exists, so the live
client is unaffected by the backend going first. Each step needs the owner's
yes at the time.

1. **Cloudflare.** The owner creates a Cloudflare account and keeps it on the
   **Free plan**. That plan is the spend cap: past its daily Workers AI
   allowance calls fail with an error and nothing is billed. Source:
   [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/),
   read 2026-12-05: "If you exceed any one of the above limits, further
   operations will fail with an error". The free allocation is 10,000 Neurons
   a day; this model costs 46.63 neurons per audio minute. Moving the account
   to a paid plan removes that cap; do not, without deciding a new one. Create
   an API token with **Workers AI - Read** and **Workers AI - Edit**, nothing
   else.
2. **Env vars, on each deployment** (dev first, prod when it ships). Set the
   token from a file on Windows, as for the JWT keys, so it never sits in shell
   history:
   ```bash
   npx convex env set CLOUDFLARE_ACCOUNT_ID "<account id>"
   npx convex env set CLOUDFLARE_AI_TOKEN --from-file cf-token.txt
   npx convex env set JOURNAL_EMAILS "you@example.com"
   # the same three with --prod for production
   ```
   `JOURNAL_EMAILS` must hold the account's stored email exactly as it was
   signed up (lower case, no spaces); unset means nobody. Sign up the listed
   address on a deployment **before** putting it in `JOURNAL_EMAILS` there:
   sign-up does not verify email, so whoever registers a listed address first
   gets the journal.
3. **Backend first**: `npx convex deploy`. Then the client, by merging to
   `main`.
4. **Check after deploy**: signed out, `/journal` shows the sign-in form; an
   account not on the list sees no microphone button; one short recording
   becomes text and its audio file is gone from the dashboard's Files.

**Switch it off** at once, without a deploy: unset `JOURNAL_EMAILS`
(`npx convex env remove JOURNAL_EMAILS`, with `--prod` on prod). `access`
then answers `allowed: false` (so the microphone button disappears), every
other journal function refuses, and no new transcription is scheduled; one already
scheduled still runs its remaining tries (three at most per entry). To stop
those too, unset `CLOUDFLARE_AI_TOKEN`: each try then fails without a call.

**Rollback**: revert the merge on `main`. The two tables stay defined (a table
definition is removed only after an export), and entries already saved are
kept. Uploads never attached to an entry (the app died between the upload and
the call) stay in storage until a sweep exists; they can be deleted by hand in the dashboard's Files.

## ⚠ Deploys are gated on a TypeScript check

`convex deploy` and `convex dev` typecheck everything matched by
`convex/tsconfig.json` **before** pushing, and a failure aborts the deploy.

This bit hard once. `convex/calendar.test.ts` uses `import.meta.glob` (a Vite
global that the Convex tsconfig has no types for), so every deploy failed on a
file the deployment does not even ship. Test files are now excluded from that
config. If a deploy ever stops with *"TypeScript typecheck via `tsc` failed"*,
check whether the offending file actually belongs in the deployment before
reaching for `--typecheck=disable`.

## Sync outage, 2026-06-15 → 2026-09-02 (resolved)

**Symptom:** nothing synced to any device for ~2.5 months. Convex prod held 110
planner days ending 2026-06-16 and never grew.

**Cause:** commit `63bd753` (2026-06-15) added `updatedAt` to the day payload and
to the `plannerDays` validator. The client shipped via Vercel; the **backend was
never deployed**, so every write was rejected:

```
ArgumentValidationError: Object contains extra field `updatedAt`
  that is not in the validator.  Path: .days[0]
```

Prod's newest row is dated one day after that commit. `focusBlockMinutes` /
`focusBreakMinutes` on `userSettings.upsert` were stale the same way. The
deploy had been blocked by the typecheck gate above.

**Not** the June I/O quota incident, which was a separate (and by then already
fixed) problem — though the read amplification behind it was still live and
would have re-blown the quota once writes resumed. See the sync section in
`CLAUDE.md` for the hot/cold split that fixes it.

**Lesson:** a client-side change to a Convex payload is a **two-sided** deploy.
Vercel ships the client on push to `main`; the backend only moves when someone
runs `npx convex deploy`. Verify both agree:

```bash
npx convex function-spec --prod | grep -A2 upsertMany   # does the validator have the new field?
```

## Verify what the live site points at

```bash
BUNDLE=$(curl -s https://ket-deepwork.vercel.app | grep -oE 'assets/index-[^"]+\.js' | head -1)
curl -s "https://ket-deepwork.vercel.app/$BUNDLE" | grep -oE '[a-z]+-[a-z]+-[0-9]+[a-z0-9.-]*\.convex\.cloud' | sort -u
# Expect: nautical-wolf-453.convex.cloud
# (happy-otter-123.convex.cloud is a placeholder string inside the Convex library — ignore)
```
