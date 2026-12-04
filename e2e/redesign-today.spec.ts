/**
 * e2e/redesign-today.spec.ts
 *
 * Redesign 2026, slice 2: the day column stops at 720px, nothing is set under
 * the 12px caption, and a task's block strip sits under its title on a mouse
 * as it does under a finger. Record: docs/features/2026-12-04-redesign-one-shell-one-row.md
 */
import { expect, test } from '@playwright/test'
import { PHONE, seedRichDay, tinyTexts } from './helpers/mobile'

const settle = (page: import('@playwright/test').Page) =>
  page.locator('[data-tour="date-nav"]').waitFor({ timeout: 30_000 })

for (const width of [1280, 1920]) {
  test(`at ${width}px the day column is at most 720px and sits beside the rail`, async ({ page }) => {
    await seedRichDay(page)
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/')
    await settle(page)

    const geom = await page.evaluate(() => {
      const day = document.querySelector('[data-tour="date-nav"]')!.getBoundingClientRect()
      const timer = [...document.querySelectorAll('h2, h3')].find((h) => h.textContent === 'Deep work timer')!.getBoundingClientRect()
      const main = document.querySelector('main')!.getBoundingClientRect()
      return { dayWidth: day.width, dayLeft: day.left, dayRight: day.right, timerLeft: timer.left, mainLeft: main.left, mainRight: main.right }
    })
    expect(geom.dayWidth).toBeLessThanOrEqual(720)
    expect(geom.timerLeft, 'the rail starts after the day column').toBeGreaterThanOrEqual(geom.dayRight)
    if (width === 1920) {
      // Centred, not pinned to the sidebar with the rest of the screen empty.
      expect(geom.dayLeft - geom.mainLeft).toBeGreaterThan(200)
    }
  })
}

test('no text on a busy desktop Today is under 12px', async ({ page }) => {
  await seedRichDay(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await settle(page)
  expect(await tinyTexts(page, 12)).toEqual([])
})

test.describe('on a phone', () => {
  test.use(PHONE)
  test('no text on a busy Today is under 12px', async ({ page }) => {
    await seedRichDay(page)
    await page.goto('/')
    await settle(page)
    expect(await tinyTexts(page, 12)).toEqual([])
  })
})

test('with a mouse, a task\'s block strip sits under its title and still starts a block', async ({ page }) => {
  await seedRichDay(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await settle(page)

  // The title's column holds the label and, under it, the strip.
  const column = (title: string) => page.locator('label').filter({ hasText: title }).locator('xpath=..').first()
  for (const title of ['Write the sync design doc', 'Buy groceries']) {
    const strip = column(title).getByRole('group').first()
    const label = column(title).locator('label').first()
    const [s, t] = [(await strip.boundingBox())!, (await label.boundingBox())!]
    expect(s.y, `${title}: strip is below the title`).toBeGreaterThanOrEqual(t.y + t.height - 1)
    expect(s.x, `${title}: strip starts inside the title column`).toBeGreaterThanOrEqual(t.x)
  }

  const start = column('Buy groceries').getByRole('group').first().getByRole('button').first()
  expect((await start.boundingBox())!.height, 'chip is a 24px mouse target').toBeGreaterThanOrEqual(24)
})

test('the day gauge is drawn as blocks: one per 30 planned minutes, filled as time is done', async ({ page }) => {
  // The rich seed plans 4h45 (five unset tasks count as 30m each) with 1h done.
  await seedRichDay(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await settle(page)

  const strip = page.getByTestId('day-gauge-strip')
  await expect(strip.locator('> span')).toHaveCount(10)
  const fills = await strip.locator('> span > span').evaluateAll((els) =>
    els.map((el) => Math.round((el.getBoundingClientRect().width / el.parentElement!.getBoundingClientRect().width) * 100)),
  )
  // 60 of 285 minutes over ten 28.5-minute segments: two full, a sliver of the third.
  expect(fills.slice(0, 2)).toEqual([100, 100])
  expect(fills[2]).toBeGreaterThan(0)
  expect(fills[2]).toBeLessThan(20)
  expect(fills.slice(3).every((f) => f === 0)).toBe(true)
  await expect(page.getByTestId('day-gauge')).toHaveAttribute('role', 'meter')
})
