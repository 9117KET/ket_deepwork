/**
 * storage/sessionUser.ts
 *
 * Who is signed in, readable outside React. The journal's uploader runs in a
 * promise chain that can outlive a sign-out, so before every server call for
 * a recording it asks this, not the id it started with: a recording is only
 * ever sent under the account that made it.
 *
 * `AuthProvider` writes it on every change of user, and clears it the moment
 * sign-out starts in this tab. It can lag the token: Convex Auth shares the
 * token across tabs through localStorage, so another tab can sign out and in
 * as someone else before this tab re-renders. This is the cheap check only;
 * before filing a recording the uploader asks the server who the caller is
 * on the token in use at that moment (`serverUserId` in journalService.ts).
 */

let current: string | null = null

export function setSessionUserId(id: string | null): void {
  current = id
}

export function sessionUserId(): string | null {
  return current
}
