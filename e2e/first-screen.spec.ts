/**
 * e2e/first-screen.spec.ts
 *
 * F1 (docs/features/2026-12-07-first-screen-google-sign-in.md): what a
 * first-time visitor sees, and every path a signed-out browser can drive.
 * The real Google round trip and a delivered reset code need a deployed
 * backend with keys and mail; they are checked by hand on dev.
 */

import { test, expect, type Page } from '@playwright/test'
import { PHONE } from './helpers/mobile'

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

test.describe('first screen', () => {
  test('a first visit shows the welcome, Google first, the email form and the guest link; no planner', async ({ page }) => {
    const errors = watchErrors(page)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Plan the day. Then do it.' })).toBeVisible()
    await expect(page.getByText(/keeps your Top 3, your focus time and your habits/)).toBeVisible()
    const google = page.getByRole('button', { name: 'Continue with Google' })
    const email = page.getByLabel('Email', { exact: true })
    await expect(google).toBeEnabled()
    await expect(email).toBeVisible()
    // Google comes before the email form in reading order.
    const gBox = await google.boundingBox()
    const eBox = await email.boundingBox()
    expect(gBox!.y).toBeLessThan(eBox!.y)
    await expect(page.getByRole('button', { name: 'Try without an account' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add task' })).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('"Try without an account" opens the planner, and it stays open within the visit', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Try without an account' }).click()
    await expect(page.getByRole('heading', { name: 'Plan the day. Then do it.' })).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Plan the day. Then do it.' })).toHaveCount(0)
  })

  test('sign-up asks for 8 characters before anything is sent', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'New here? Create an account' }).click()
    await page.getByLabel('Email', { exact: true }).fill('someone@example.com')
    await page.getByLabel('Password', { exact: true }).fill('short')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('alert')).toHaveText('Choose a password of at least 8 characters.')
  })

  test('forgot password: its own screen, an empty address refused, and the way back', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Forgot password?' }).click()
    await expect(page.getByRole('heading', { name: 'Set a new password' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Email me a code' }).click()
    await expect(page.getByRole('alert')).toHaveText('Enter your email address.')

    await page.getByRole('button', { name: 'Back to sign in' }).click()
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  })

  // Sending a code needs a real Convex backend; CI builds against a placeholder URL
  // (`.github/workflows/ci.yml`), so this runs locally only. The sending itself is
  // covered by `convex/authAccounts.test.ts`.
  test('forgot password: same reply for any address, then the code step checks its fields', async ({ page }) => {
    test.skip((process.env.VITE_CONVEX_URL ?? '').includes('placeholder'), 'needs a real Convex backend')
    await page.goto('/')
    await page.getByRole('button', { name: 'Forgot password?' }).click()
    await page.getByLabel('Email', { exact: true }).fill('nobody-here@example.com')
    await page.getByRole('button', { name: 'Email me a code' }).click()
    await expect(
      page.getByText('If an account exists for nobody-here@example.com, a code is on its way. It works for 15 minutes.'),
    ).toBeVisible()
    await expect(page.getByLabel('Email', { exact: true })).toBeDisabled()

    const codeField = page.getByLabel('Code from the email')
    await codeField.fill('12ab34')
    await expect(codeField).toHaveValue('1234')
    await page.getByRole('button', { name: 'Set new password' }).click()
    await expect(page.getByRole('alert')).toHaveText('Enter the 8-digit code from the email.')

    await codeField.fill('12345678')
    await page.getByLabel('New password').fill('short')
    await page.getByRole('button', { name: 'Set new password' }).click()
    await expect(page.getByRole('alert')).toHaveText('Choose a new password of at least 8 characters.')

    await page.getByRole('button', { name: 'Back to sign in' }).click()
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  })

  test('keyboard: Tab reaches Google, the fields and the submit in order', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Continue with Google' }).focus()
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('Email', { exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Forgot password?' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeFocused()
  })

  for (const width of [280, 390]) {
    test(`fits a ${width}px phone with 44px targets`, async ({ browser }) => {
      const context = await browser.newContext({ ...PHONE, viewport: { width, height: 800 } })
      const page = await context.newPage()
      await page.goto('/')
      await page.evaluate(() => document.fonts.ready)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      for (const name of ['Continue with Google', 'Sign in', 'Forgot password?', 'Try without an account', 'New here? Create an account']) {
        const box = await page.getByRole('button', { name, exact: true }).boundingBox()
        expect(box!.height, name).toBeGreaterThanOrEqual(44)
      }
      await context.close()
    })
  }
})
