/**
 * update/useAutoUpdate.ts
 *
 * Wires `createUpdateController` to the page: when to ask whether a newer
 * build is live, and when to try the reload. The rules are in autoUpdate.ts.
 */

import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import {
  CHECK_INTERVAL_MS,
  DEV_BUILD_ID,
  TRIED_KEY,
  VERSION_URL,
  createUpdateController,
  isPageSafeToReload,
  parseVersion,
  type EditedField,
  type UpdateController,
} from './autoUpdate'
import { readActiveBlock } from '../storage/activeBlock'

async function fetchRemoteId(): Promise<string | null> {
  try {
    // `no-store` and a changing query: neither the browser cache nor a CDN may answer for the server.
    const res = await fetch(`${VERSION_URL}?t=${Date.now()}`, { cache: 'no-store', credentials: 'omit' })
    if (!res.ok) return null
    return parseVersion(await res.json())
  } catch {
    return null
  }
}

function readTried(): string | null {
  try {
    return window.sessionStorage.getItem(TRIED_KEY)
  } catch {
    return null
  }
}

function writeTried(id: string): void {
  try {
    window.sessionStorage.setItem(TRIED_KEY, id)
  } catch {
    // Storage unavailable: the in-memory `reloaded` flag still stops a second reload from this page.
  }
}

export function useAutoUpdate(): void {
  const controllerRef = useRef<UpdateController | null>(null)
  const location = useLocation()

  useEffect(() => {
    if (__BUILD_ID__ === DEV_BUILD_ID) return
    // Fields typed into on this page, so a draft is never reloaded away.
    const edited = new Set<HTMLInputElement | HTMLTextAreaElement>()
    const editedFields = (): EditedField[] => {
      const fields: EditedField[] = []
      for (const el of edited) {
        if (!el.isConnected) {
          edited.delete(el)
          continue
        }
        fields.push({
          isConnected: true,
          value: el.value,
          holdsDraft: el.form != null || el.closest("[data-draft]") != null,
        })
      }
      return fields
    }
    const onInput = (event: Event) => {
      const el = event.target
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) edited.add(el)
    }

    const controller = createUpdateController({
      currentId: __BUILD_ID__,
      fetchRemoteId,
      isSafeToReload: () => readActiveBlock()?.status !== 'running' && isPageSafeToReload(document, editedFields()),
      isVisible: () => document.visibilityState === 'visible',
      reload: () => window.location.reload(),
      getTried: readTried,
      setTried: writeTried,
      now: () => Date.now(),
    })
    controllerRef.current = controller

    // Back in the foreground: ask, and reload at once if a newer build is live.
    const onForeground = () => {
      if (document.visibilityState !== 'visible') return
      void controller.check({ force: true }).then(() => controller.applyIfSafe())
    }
    const onOnline = () => void controller.check()
    const onActivity = () => controller.noteActivity()

    document.addEventListener('visibilitychange', onForeground)
    window.addEventListener('pageshow', onForeground)
    window.addEventListener('online', onOnline)
    window.addEventListener('pointerdown', onActivity, { passive: true })
    window.addEventListener('keydown', onActivity)
    document.addEventListener('input', onInput, true)

    // While open: ask every few minutes, and try a waiting update every half minute.
    const checkTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void controller.check()
    }, CHECK_INTERVAL_MS)
    const applyTimer = window.setInterval(() => controller.tick(), 30_000)

    void controller.check({ force: true })

    return () => {
      controllerRef.current = null
      document.removeEventListener('visibilitychange', onForeground)
      window.removeEventListener('pageshow', onForeground)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('pointerdown', onActivity)
      window.removeEventListener('keydown', onActivity)
      document.removeEventListener('input', onInput, true)
      window.clearInterval(checkTimer)
      window.clearInterval(applyTimer)
    }
  }, [])

  // A route change is a natural seam: the next screen can just as well be the new build's.
  useEffect(() => {
    controllerRef.current?.applyIfSafe()
  }, [location.pathname])
}
