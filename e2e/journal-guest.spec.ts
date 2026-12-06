/**
 * e2e/journal-guest.spec.ts
 *
 * The journal as a guest, the one identity e2e can drive: no record button
 * on Today, the sign-in form on /journal and no entry list, on a phone and on
 * a desktop. A guest also sends no journal function to the backend at all:
 * every message the page sends over Convex's socket is read, and none names
 * a `journal:` function.
 */

import { test, expect, type Page } from '@playwright/test'
import { PHONE } from './helpers/mobile'

async function guest(page: Page) {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('deepblock_guest_session', '1')
    window.localStorage.setItem('deepblock_tour_done', '1')
  })
}

/** Every Convex message the page sends that names a journal function. */
function watchJournalCalls(page: Page): string[] {
  const calls: string[] = []
  page.on('websocket', (ws) => {
    ws.on('framesent', (frame) => {
      const payload = typeof frame.payload === 'string' ? frame.payload : frame.payload.toString('utf8')
      const match = payload.match(/"journal:[A-Za-z]+"/g)
      if (match) calls.push(...match)
    })
  })
  page.on('request', (req) => {
    if (/journal:/.test(req.postData() ?? '')) calls.push(req.url())
  })
  return calls
}

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

const SIZES = [
  { name: 'phone 390x844 with touch', options: PHONE },
  { name: 'desktop 1280x900', options: { viewport: { width: 1280, height: 900 } } },
] as const

for (const size of SIZES) {
  test.describe(size.name, () => {
    test('Today has no record button, and no journal call is sent', async ({ browser }) => {
      const context = await browser.newContext({ ...size.options })
      const page = await context.newPage()
      const calls = watchJournalCalls(page)
      const errors = watchErrors(page)
      await guest(page)
      await page.goto('/')
      // Today has rendered: the day header is there.
      await expect(page.locator('[data-tour="date-nav"]')).toBeVisible()
      await page.waitForTimeout(1500)
      await expect(page.getByRole('button', { name: 'Record a journal entry' })).toHaveCount(0)
      await expect(page.getByTestId('journal-mic-spacer')).toHaveCount(0)
      // No Journal link in the sidebar or the menu for a guest.
      await expect(page.getByRole('link', { name: 'Journal', exact: true })).toHaveCount(0)
      expect(calls, 'a guest sent a journal function').toEqual([])
      expect(errors).toEqual([])
      await context.close()
    })

    test('/journal shows the sign-in form and no entry list', async ({ browser }) => {
      const context = await browser.newContext({ ...size.options })
      const page = await context.newPage()
      const calls = watchJournalCalls(page)
      const errors = watchErrors(page)
      await guest(page)
      await page.goto('/journal')
      await expect(page.locator('#email')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Your journal' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Journal', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Record an entry' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Write an entry' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Export' })).toHaveCount(0)
      await expect(page.getByText("The journal isn't open for this account yet")).toHaveCount(0)
      await expect(page.getByText('Something went wrong')).toHaveCount(0)
      await page.waitForTimeout(1000)
      expect(calls, 'a guest sent a journal function').toEqual([])
      expect(errors).toEqual([])
      await context.close()
    })
  })
}
