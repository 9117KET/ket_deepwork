/**
 * e2e/redesign-review.spec.ts
 *
 * Redesign 2026, slice 4: Review draws each day as a row of 30-minute blocks
 * on one shared scale (solid = on the timer, faded = logged by hand), and each
 * habit's seven days as block marks.
 * Record: docs/features/2026-12-04-redesign-one-shell-one-row.md
 */
import { expect, test, type Page } from '@playwright/test'
import { tinyTexts } from './helpers/mobile'

/** Today: 45m on the timer and 30m by hand. One habit, kept today. */
async function seedWeek(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const d = new Date()
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    window.sessionStorage.setItem('deepblock_guest_session', '1')
    window.localStorage.setItem('deepblock_tour_done', '1')
    const started = new Date(d.getTime() - 60 * 60 * 1000)
    window.localStorage.setItem(
      'deepblock_state_v1',
      JSON.stringify({
        version: 1,
        state: {
          habitDefinitions: [{ id: 'habit-read', label: 'Read 20 minutes' }],
          days: {
            [iso]: {
              date: iso,
              tasks: [{ id: 't1', title: 'Write the report', sectionId: 'highPriority', date: iso, isDone: false, durationMinutes: 120 }],
              deepWorkSessions: [
                { id: 's1', label: 'Write the report', durationMinutes: 45, startedAt: started.toISOString(), finishedAt: new Date(started.getTime() + 45 * 60000).toISOString(), taskId: 't1' },
                { id: 's2', label: 'Write the report', durationMinutes: 30, startedAt: d.toISOString(), source: 'manual', loggedAt: d.toISOString(), taskId: 't1' },
              ],
              habitCompletions: { 'habit-read': true },
            },
          },
          activeDays: [iso],
        },
      }),
    )
  })
}

/** Width in px of the solid and faded parts of each block in a strip. */
const blockParts = (row: import('@playwright/test').Locator) =>
  row.locator('[aria-hidden="true"]').first().evaluate((strip) =>
    [...strip.children].map((block) => {
      const total = block.getBoundingClientRect().width
      const parts = [...block.children].map((part) => Math.round((part.getBoundingClientRect().width / total) * 100))
      return parts
    }),
  )

test('each day is a row of 30-minute blocks: timer time solid, hand-logged time faded after it', async ({ page }) => {
  await seedWeek(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/review')
  const days = page.getByTestId('review-days')
  await expect(days.getByRole('listitem')).toHaveCount(7)
  await expect(page.getByText('One block is 30m')).toBeVisible()

  const today = days.locator('li[aria-current="date"]')
  await expect(today).toContainText('1.3h')
  // 45m earned then 30m by hand over 30-minute blocks: full, half and half, half faded, then empty.
  const parts = await blockParts(today)
  expect(parts).toHaveLength(10)
  expect(parts.slice(0, 4)).toEqual([[100], [50, 50], [50], []])

  // Every row is on the same scale, so the strips line up.
  const widths = await days.getByRole('listitem').evaluateAll((rows) =>
    rows.map((row) => Math.round(row.querySelector('[aria-hidden="true"]')!.getBoundingClientRect().width)),
  )
  expect(new Set(widths).size).toBe(1)

  await expect(page.getByText('On the timer')).toBeVisible()
  await expect(page.getByText('Logged by hand: 0.5h')).toBeVisible()
  await expect(page.getByRole('meter', { name: "This week's deep work against the goal" })).toHaveAttribute('aria-valuetext', '1.3h of 20h')
  await expect(page.getByText(/to go\./)).toBeVisible()
})

test('a habit shows seven marks and says how many days were kept', async ({ page }) => {
  await seedWeek(page)
  await page.goto('/review')
  await expect(page.getByRole('heading', { name: 'Habits' })).toBeVisible()
  const marks = page.getByRole('img', { name: '1 of 7 days' })
  await expect(marks).toBeVisible()
  expect(await marks.locator('span').count()).toBe(7)
})

for (const view of [
  { name: 'Fold cover', width: 280, height: 653 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'landscape phone', width: 844, height: 390 },
  { name: 'laptop', width: 1280, height: 800 },
]) {
  test(`Review fits a ${view.name} (${view.width}x${view.height}) with nothing under 12px`, async ({ page }) => {
    await seedWeek(page)
    await page.setViewportSize({ width: view.width, height: view.height })
    await page.goto('/review')
    await expect(page.getByTestId('review-days')).toBeVisible()
    // Measured once the web fonts are in: a fallback face is wider and says nothing about the page.
    await page.evaluate(() => document.fonts.ready)
    const wide = await page.evaluate(() => {
      const limit = document.documentElement.clientWidth
      const over = [...document.querySelectorAll('body *')]
        .filter((el) => el.getBoundingClientRect().right > limit + 0.5)
        .map((el) => el.tagName + '.' + String(el.className).slice(0, 50) + ' right=' + el.getBoundingClientRect().right.toFixed(1) + ' ' + (el.textContent ?? '').slice(0, 30))
      return { overflow: document.documentElement.scrollWidth - limit, over }
    })
    expect(wide.over, 'elements past the right edge').toEqual([])
    expect(wide.overflow).toBeLessThanOrEqual(0)
    expect(await tinyTexts(page, 12)).toEqual([])
  })
}

test('a past week has no "to go" line', async ({ page }) => {
  await seedWeek(page)
  await page.goto('/review')
  await page.getByRole('button', { name: 'Previous week' }).click()
  await expect(page.getByRole('heading', { name: 'Week' })).toBeVisible()
  await expect(page.getByText(/to go\./)).toHaveCount(0)
})
