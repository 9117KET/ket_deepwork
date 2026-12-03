/**
 * update/autoUpdate.ts
 *
 * Picking up a new release without a hard refresh.
 *
 * There is no service worker, so the only thing keeping an old build alive is
 * a page that never reloads: a tab left open for days, or the home-screen app
 * on a phone, which iOS keeps in memory between uses. That page went on
 * running old code against a new backend until someone thought to refresh it.
 *
 * Every build writes `/version.json` holding its build id, and the same id is
 * compiled into the bundle. The page asks for that file when it comes back to
 * the foreground, when it regains the network, and every few minutes while it
 * is open. When the ids differ a newer build is live, and the page reloads at
 * the first moment that costs the user nothing.
 *
 * Rules, each with a reason:
 *
 *  - **Never reload over unsaved input.** A typed draft, a field with focus
 *    or an open sheet blocks it (`hasUnsavedDraft`). The update waits and is tried again on the
 *    next foreground, navigation or quiet minute. The planner's own state is
 *    already safe: localStorage is the source of truth and pending syncs are
 *    flushed on unload.
 *  - **Never during a running focus block.** The countdown would survive (it
 *    is mirrored to localStorage), but a fresh page cannot play the end chime
 *    until it is touched, and the block is the one thing not to disturb.
 *  - **Coming back to the foreground is the best moment**, so that is when it
 *    reloads at once. Mid-session it waits for a route change or a minute
 *    without a touch or a key.
 *  - **One reload per build id** (sessionStorage). If the reload did not bring
 *    the new build (a CDN still serving the old page), it is not tried again
 *    for that id, so a reload loop is impossible.
 *  - **A failed check changes nothing.** Offline, a 404 or a body that is not
 *    the expected JSON all mean "no news".
 *  - **Off in development**, where the id is "dev".
 *
 * This is pure logic with its environment passed in, so the rules are unit
 * tested without a browser. `useAutoUpdate` wires it to the page.
 */

export const DEV_BUILD_ID = 'dev'
export const VERSION_URL = '/version.json'
/** sessionStorage key: the build id this tab already reloaded for. */
export const TRIED_KEY = 'deepblock_update_tried'
/** How often an open, visible page asks. */
export const CHECK_INTERVAL_MS = 5 * 60_000
/** Checks closer together than this are skipped (foreground, focus and online often fire together). */
export const MIN_CHECK_GAP_MS = 20_000
/** A page untouched this long, with nothing typed, may reload mid-session. */
export const IDLE_BEFORE_RELOAD_MS = 60_000

/** The build id in a fetched version file, or null when it is not one. */
export function parseVersion(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const id = (body as { id?: unknown }).id
  if (typeof id !== 'string') return null
  const trimmed = id.trim()
  // An id is a short token. Anything else is not our file (an HTML fallback, a proxy page).
  return /^[A-Za-z0-9._-]{1,64}$/.test(trimmed) ? trimmed : null
}

/** Whether `remote` is a build this page should move to. */
export function isNewerBuild(current: string, remote: string | null, alreadyTriedFor: string | null): boolean {
  if (current === DEV_BUILD_ID) return false
  if (!remote || remote === DEV_BUILD_ID) return false
  if (remote === current) return false
  return remote !== alreadyTriedFor
}

export interface UpdateEnv {
  currentId: string
  /** The live build id, or null when it could not be read. Must not throw. */
  fetchRemoteId: () => Promise<string | null>
  /** Nothing typed, nothing focused, no sheet open. */
  isSafeToReload: () => boolean
  isVisible: () => boolean
  reload: () => void
  getTried: () => string | null
  setTried: (id: string) => void
  now: () => number
}

export interface UpdateController {
  /** Ask the server. `force` skips the minimum gap (used when the page returns to the foreground). */
  check: (opts?: { force?: boolean }) => Promise<void>
  /** Reload now if an update is waiting and it is safe. Returns whether it reloaded. */
  applyIfSafe: () => boolean
  /** Record a touch or a key, for the idle rule. */
  noteActivity: () => void
  /** Called on a timer: reloads a waiting update once the page has been idle. */
  tick: () => boolean
  /** The build id waiting to be applied, or null. */
  pendingId: () => string | null
}

export function createUpdateController(env: UpdateEnv): UpdateController {
  let pending: string | null = null
  let lastCheckAt = -Infinity
  let lastActivityAt = env.now()
  let checking = false
  let reloaded = false

  const applyIfSafe = (): boolean => {
    if (reloaded || !pending) return false
    if (!env.isSafeToReload()) return false
    // Recorded before the reload, so the fresh page sees it and cannot loop.
    env.setTried(pending)
    reloaded = true
    env.reload()
    return true
  }

  const check = async ({ force = false }: { force?: boolean } = {}): Promise<void> => {
    if (reloaded || checking) return
    if (env.currentId === DEV_BUILD_ID) return
    const now = env.now()
    if (!force && now - lastCheckAt < MIN_CHECK_GAP_MS) return
    lastCheckAt = now
    checking = true
    try {
      const remote = await env.fetchRemoteId()
      pending = isNewerBuild(env.currentId, remote, env.getTried()) ? remote : null
    } catch {
      // A failed check is no news.
    } finally {
      checking = false
    }
  }

  return {
    check,
    applyIfSafe,
    noteActivity: () => {
      lastActivityAt = env.now()
    },
    tick: () => {
      if (!pending || !env.isVisible()) return false
      if (env.now() - lastActivityAt < IDLE_BEFORE_RELOAD_MS) return false
      return applyIfSafe()
    },
    pendingId: () => pending,
  }
}

/** A field the user typed into, as far as a reload is concerned. */
export interface EditedField {
  isConnected: boolean
  value: string
  /** Inside a <form>, or marked `data-draft`: its text is not saved until it is submitted. */
  holdsDraft: boolean
}

/**
 * Whether typed text would be lost. Only fields the user edited on this page
 * count, and only those that keep a draft: a field in a form (the add line,
 * sign-in, a new challenge) or one marked `data-draft`. A field that saves as
 * it goes (the timer's label, the weekly goal) holds nothing a reload loses,
 * and a prefilled field nobody touched holds nothing at all. Counting every
 * non-empty field would block the update for ever: the timer's label is never
 * empty.
 */
export function hasUnsavedDraft(edited: Iterable<EditedField>): boolean {
  for (const field of edited) {
    if (field.isConnected && field.holdsDraft && field.value.trim() !== '') return true
  }
  return false
}

/**
 * Things on screen that a reload would take away: a sheet or dialog, and a
 * toast (`.toast-dock`: Undo, with the calendar removal that waits behind it,
 * and the "log this?" and "mark done?" offers). `data-no-auto-reload` marks
 * anything else.
 */
const BLOCKING = '[role="dialog"], [role="alertdialog"], dialog[open], .toast-dock, [data-no-auto-reload]'

/**
 * Nothing on the page would be lost by reloading it: no sheet, dialog or toast
 * is open, no field has focus, and no edited field holds a draft.
 */
export function isPageSafeToReload(doc: Document, edited: Iterable<EditedField> = []): boolean {
  if (doc.querySelector(BLOCKING)) return false
  const active = doc.activeElement
  if (active && active !== doc.body) {
    const tag = active.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false
    if ((active as HTMLElement).isContentEditable) return false
  }
  return !hasUnsavedDraft(edited)
}
