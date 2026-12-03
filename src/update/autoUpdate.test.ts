import { describe, expect, it, vi } from 'vitest'
import {
  IDLE_BEFORE_RELOAD_MS,
  MIN_CHECK_GAP_MS,
  createUpdateController,
  hasUnsavedDraft,
  isNewerBuild,
  parseVersion,
  type UpdateEnv,
} from './autoUpdate'

function setup(over: Partial<UpdateEnv> & { remote?: string | null } = {}) {
  const state = { remote: over.remote === undefined ? 'b2' : over.remote, safe: true, visible: true, now: 1_000_000, tried: null as string | null }
  const reload = vi.fn()
  const fetchRemoteId = vi.fn(async () => state.remote)
  const env: UpdateEnv = {
    currentId: 'b1',
    fetchRemoteId,
    isSafeToReload: () => state.safe,
    isVisible: () => state.visible,
    reload,
    getTried: () => state.tried,
    setTried: (id) => {
      state.tried = id
    },
    now: () => state.now,
    ...over,
  }
  return { controller: createUpdateController(env), state, reload, fetchRemoteId }
}

describe('parseVersion', () => {
  it('reads the id', () => {
    expect(parseVersion({ id: 'abc123' })).toBe('abc123')
    expect(parseVersion({ id: ' 3a095b7 ' })).toBe('3a095b7')
  })
  it('refuses anything that is not a version file', () => {
    for (const body of [null, undefined, 'abc', 42, {}, { id: 7 }, { id: '' }, { id: '<!doctype html>' }, { id: 'x'.repeat(65) }]) {
      expect(parseVersion(body)).toBeNull()
    }
  })
})

describe('isNewerBuild', () => {
  it('is true only for a different, real id not yet tried', () => {
    expect(isNewerBuild('b1', 'b2', null)).toBe(true)
    expect(isNewerBuild('b1', 'b1', null)).toBe(false)
    expect(isNewerBuild('b1', null, null)).toBe(false)
    expect(isNewerBuild('b1', 'b2', 'b2')).toBe(false)
    expect(isNewerBuild('b1', 'b3', 'b2')).toBe(true)
  })
  it('is always false in development', () => {
    expect(isNewerBuild('dev', 'b2', null)).toBe(false)
    expect(isNewerBuild('b1', 'dev', null)).toBe(false)
  })
})

describe('createUpdateController', () => {
  it('reloads once when a newer build is live and the page is safe', async () => {
    const { controller, reload, state } = setup()
    await controller.check({ force: true })
    expect(controller.pendingId()).toBe('b2')
    expect(controller.applyIfSafe()).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(state.tried).toBe('b2')
    // Nothing after the reload was asked for.
    expect(controller.applyIfSafe()).toBe(false)
    await controller.check({ force: true })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does nothing when the build is the same', async () => {
    const { controller, reload } = setup({ remote: 'b1' })
    await controller.check({ force: true })
    expect(controller.applyIfSafe()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('waits while something is typed, then reloads when it is safe again', async () => {
    const { controller, reload, state } = setup()
    state.safe = false
    await controller.check({ force: true })
    expect(controller.applyIfSafe()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(state.tried).toBeNull()
    state.safe = true
    expect(controller.applyIfSafe()).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('never reloads twice for the same build id (no loop when the CDN is behind)', async () => {
    const { controller, reload } = setup({ getTried: () => 'b2' })
    await controller.check({ force: true })
    expect(controller.pendingId()).toBeNull()
    expect(controller.applyIfSafe()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('treats a failed or unreadable check as no news', async () => {
    const failing = setup({ fetchRemoteId: async () => { throw new Error('offline') } })
    await failing.controller.check({ force: true })
    expect(failing.controller.applyIfSafe()).toBe(false)
    const empty = setup({ remote: null })
    await empty.controller.check({ force: true })
    expect(empty.controller.applyIfSafe()).toBe(false)
  })

  it('never checks in development', async () => {
    const { controller, fetchRemoteId } = setup({ currentId: 'dev' })
    await controller.check({ force: true })
    expect(fetchRemoteId).not.toHaveBeenCalled()
  })

  it('skips checks that come too close together unless forced', async () => {
    const { controller, fetchRemoteId, state } = setup({ remote: 'b1' })
    await controller.check()
    await controller.check()
    expect(fetchRemoteId).toHaveBeenCalledTimes(1)
    await controller.check({ force: true })
    expect(fetchRemoteId).toHaveBeenCalledTimes(2)
    state.now += MIN_CHECK_GAP_MS + 1
    await controller.check()
    expect(fetchRemoteId).toHaveBeenCalledTimes(3)
  })

  it('mid-session, reloads only after a quiet minute on a visible page', async () => {
    const { controller, reload, state } = setup()
    await controller.check({ force: true })
    controller.noteActivity()
    state.now += IDLE_BEFORE_RELOAD_MS - 1
    expect(controller.tick()).toBe(false)
    state.now += 2
    state.visible = false
    expect(controller.tick()).toBe(false)
    state.visible = true
    expect(controller.tick()).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a touch restarts the quiet minute', async () => {
    const { controller, reload, state } = setup()
    await controller.check({ force: true })
    state.now += IDLE_BEFORE_RELOAD_MS + 1
    controller.noteActivity()
    expect(controller.tick()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('drops a waiting update when the server goes back to the running build', async () => {
    const { controller, state } = setup()
    state.safe = false
    await controller.check({ force: true })
    expect(controller.pendingId()).toBe('b2')
    state.remote = 'b1'
    await controller.check({ force: true })
    expect(controller.pendingId()).toBeNull()
  })
})

describe('hasUnsavedDraft', () => {
  const field = (over: Partial<{ isConnected: boolean; value: string; holdsDraft: boolean }> = {}) => ({
    isConnected: true,
    value: 'half typed',
    holdsDraft: true,
    ...over,
  })
  it('is true for typed text in a form field still on the page', () => {
    expect(hasUnsavedDraft([field()])).toBe(true)
  })
  it('ignores a field that was emptied, removed, or saves as it goes', () => {
    expect(hasUnsavedDraft([])).toBe(false)
    expect(hasUnsavedDraft([field({ value: '' }), field({ value: '   ' })])).toBe(false)
    expect(hasUnsavedDraft([field({ isConnected: false })])).toBe(false)
    // The timer's label: edited, never empty, but stored on every keystroke.
    expect(hasUnsavedDraft([field({ holdsDraft: false, value: 'Deep work block' })])).toBe(false)
  })
})
