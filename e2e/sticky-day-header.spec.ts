/**
 * e2e/sticky-day-header.spec.ts
 *
 * Today's day header (the date, Previous / Today / Next and the day gauge)
 * stays pinned while the day scrolls, on a phone (the window scrolls) and on a
 * desktop or a landscape phone (<main> scrolls). It sits under the tab bar,
 * the toasts and every sheet, and on a phone held sideways it stays inside the
 * 30% chrome budget.
 *
 * A Playwright click scrolls its target into view first, so a click alone
 * would pass on a header that scrolls away. Each test therefore proves the
 * page is scrolled and the header is at the top of the viewport before it
 * clicks.
 */

import { expect, test, type Page } from '@playwright/test'
import { PHONE } from './helpers/mobile'

const TASK_COUNT = 30

/** Today as a guest day with 30 half-hour tasks, long enough to scroll on any screen. */
async function seedLongDay(page: Page) {
  await page.addInitScript((count) => {
    const d = new Date()
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    window.sessionStorage.setItem('deepblock_guest_session', '1')
    window.localStorage.setItem('deepblock_tour_done', '1')
    window.sessionStorage.setItem('review_reminder_dismissed_monthly', '1')
    window.sessionStorage.setItem('review_reminder_dismissed_weekly', '1')
    window.sessionStorage.setItem(`shutdown_reminder_shown_${iso}`, '1')
    const tasks = Array.from({ length: count }, (_, i) => ({
      id: `long-${i + 1}`,
      title: `Long day task ${i + 1}`,
      sectionId: 'highPriority',
      date: iso,
      isDone: i < 3,
      // One task with no length, so the gauge adds "1 counted as 30m".
      ...(i === count - 1 ? {} : { durationMinutes: 30 }),
    }))
    // An earned block, so the status line also shows the deep-work pill.
    const started = new Date(d.getTime() - 60 * 60 * 1000)
    const sessions = [
      {
        id: 'long-session',
        label: 'Long day task 4',
        durationMinutes: 45,
        startedAt: started.toISOString(),
        finishedAt: new Date(started.getTime() + 45 * 60 * 1000).toISOString(),
        taskId: 'long-4',
      },
    ]
    window.localStorage.setItem(
      'deepblock_state_v1',
      JSON.stringify({
        version: 1,
        state: {
          days: { [iso]: { date: iso, tasks, deepWorkSessions: sessions, habitCompletions: {} } },
          activeDays: [iso],
        },
      }),
    )
  }, TASK_COUNT)
}

async function openLongDay(page: Page) {
  await seedLongDay(page)
  await page.goto('/')
  await expect(page.getByTestId('day-header')).toBeVisible({ timeout: 40_000 })
  await expect(page.getByText(`Long day task ${TASK_COUNT}`, { exact: true }).first()).toBeAttached()
}

/** Scrolls whichever element scrolls the day to its end; returns its offset. */
async function scrollToEnd(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const main = document.querySelector('main')!
    const mainScrolls = getComputedStyle(main).overflowY !== 'visible' && main.scrollHeight > main.clientHeight
    if (mainScrolls) main.scrollTop = main.scrollHeight
    else window.scrollTo(0, document.documentElement.scrollHeight)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    return mainScrolls ? main.scrollTop : window.scrollY
  })
}

/** The header's box, the viewport height, and whether it is marked stuck. */
async function headerBox(page: Page) {
  return page.getByTestId('day-header').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, vh: window.innerHeight, stuck: el.hasAttribute('data-stuck') }
  })
}

/** Scrolls to the end and proves the header is pinned and fully on screen. */
async function expectPinnedAfterScroll(page: Page, maxTop: number) {
  const offset = await scrollToEnd(page)
  expect(offset, 'the day did not scroll').toBeGreaterThan(300)
  await expect.poll(async () => (await headerBox(page)).stuck, { message: 'header never marked stuck' }).toBe(true)
  const box = await headerBox(page)
  expect(box.top).toBeGreaterThanOrEqual(0)
  expect(box.top).toBeLessThanOrEqual(maxTop)
  expect(box.bottom).toBeLessThan(box.vh)

  const header = page.getByTestId('day-header')
  for (const name of ['Previous day', 'Next day']) {
    const button = header.getByRole('button', { name })
    const r = (await button.boundingBox())!
    expect(r.y, `${name} above the viewport`).toBeGreaterThanOrEqual(0)
    // Nothing covers the button: the point at its centre hits the button itself.
    const hit = await page.evaluate(
      ({ x, y, label }) => {
        const el = document.elementFromPoint(x, y)
        return !!el?.closest(`[aria-label="${label}"]`)
      },
      { x: r.x + r.width / 2, y: r.y + r.height / 2, label: name },
    )
    expect(hit, `${name} is covered`).toBe(true)
  }
  return offset
}

/** Clicks Previous day while scrolled and checks the date changed in place. */
async function stepBackWhilePinned(page: Page) {
  const heading = page.getByTestId('day-header').getByRole('heading', { level: 2 })
  const before = await heading.innerText()
  await page.getByTestId('day-header').getByRole('button', { name: 'Previous day' }).click()
  await expect(heading).not.toHaveText(before)
}

test.describe('phone 390x844', () => {
  test.use(PHONE)

  test('the day header stays pinned above the scrolled day and under the tab bar and sheets', async ({ page }) => {
    await openLongDay(page)
    await expectPinnedAfterScroll(page, 60)

    if (process.env.STICKY_SHOTS) {
      await page.screenshot({ path: `${process.env.STICKY_SHOTS}/phone-scrolled.png` })
    }

    // The tab bar is above the header in the stacking order.
    const z = await page.evaluate(() => {
      const header = document.querySelector('[data-testid="day-header"]')!
      const bar = Array.from(document.querySelectorAll('nav, div')).find(
        (el) => getComputedStyle(el).position === 'fixed' && el.getBoundingClientRect().bottom >= window.innerHeight - 1,
      )!
      return { header: Number(getComputedStyle(header).zIndex), bar: Number(getComputedStyle(bar).zIndex) }
    })
    expect(z.bar).toBeGreaterThan(z.header)

    // An opened sheet covers the header: the header's centre no longer hits it.
    await page
      .locator('[data-task-id="long-30"]')
      .getByRole('button', { name: 'Task options' })
      .first()
      .click()
    await expect(page.getByTestId('task-action-sheet')).toBeVisible()
    const covered = await page.getByTestId('day-header').evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !el.contains(hit)
    })
    expect(covered, 'the sheet does not cover the day header').toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('task-action-sheet')).toBeHidden()

    await expectPinnedAfterScroll(page, 60)
    await stepBackWhilePinned(page)
  })
})

test.describe('phone 390x844 with a notch', () => {
  test.use(PHONE)

  test('once stuck, the header clears the notch and its ground fills the strip above it', async ({ page }) => {
    await openLongDay(page)
    // Stand in for a 47px top inset (index.css reads it through --safe-top).
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--safe-top', '47px')
      window.dispatchEvent(new Event('resize'))
    })
    await scrollToEnd(page)
    await expect.poll(async () => (await headerBox(page)).stuck).toBe(true)
    const box = await headerBox(page)
    expect(box.top).toBeGreaterThanOrEqual(47)
    expect(box.top).toBeLessThanOrEqual(60)
    const inNotch = await page.evaluate(() => {
      const hit = document.elementFromPoint(195, 10)
      return !!hit && !!document.querySelector('[data-testid="day-header"]')?.contains(hit)
    })
    expect(inNotch, 'content shows through the notch strip').toBe(true)
  })
})

test.describe('desktop 1280x900', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('a row scrolled to the top lands below the pinned header, not under it', async ({ page }) => {
    await openLongDay(page)
    await scrollToEnd(page)
    await expect.poll(async () => (await headerBox(page)).stuck).toBe(true)
    // The first row is far above. Aligning it to the top is the worst case for
    // a sticky header; scroll-padding-top keeps it clear.
    const target = page.getByRole('checkbox').first()
    await target.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const headerBottom = (await headerBox(page)).bottom
    const r = (await target.boundingBox())!
    expect(r.y, 'focused control hidden under the header').toBeGreaterThanOrEqual(headerBottom)
  })

  test('the day header stays pinned while <main> scrolls', async ({ page }) => {
    await openLongDay(page)
    await expectPinnedAfterScroll(page, 30)

    if (process.env.STICKY_SHOTS) {
      await page.screenshot({ path: `${process.env.STICKY_SHOTS}/desktop-scrolled.png` })
    }

    await stepBackWhilePinned(page)
  })

  test('at rest the header is not marked stuck', async ({ page }) => {
    await openLongDay(page)
    await page.waitForTimeout(300)
    expect((await headerBox(page)).stuck).toBe(false)
  })
})

test.describe('landscape phone 844x390', () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true })

  test('the pinned header and the chrome above it take under 30% of the height', async ({ page }) => {
    await openLongDay(page)
    await expectPinnedAfterScroll(page, 80)

    if (process.env.STICKY_SHOTS) {
      await page.screenshot({ path: `${process.env.STICKY_SHOTS}/landscape-scrolled.png` })
    }

    // Everything from the top of the screen to the bottom of the pinned header
    // (its ground bleeds 4px below the box), plus any bottom-fixed bar.
    const chrome = await page.evaluate(() => {
      const header = document.querySelector('[data-testid="day-header"]')!
      const groundBottom = header.getBoundingClientRect().bottom + 4
      let bottomBars = 0
      for (const el of Array.from(document.querySelectorAll('nav, div'))) {
        if (getComputedStyle(el).position !== 'fixed') continue
        const r = el.getBoundingClientRect()
        if (r.height > 0 && r.height < 200 && r.bottom >= window.innerHeight - 1 && r.width > window.innerWidth / 2) {
          bottomBars += r.height
        }
      }
      return { used: groundBottom + bottomBars, vh: window.innerHeight }
    })
    console.log(`landscape pinned chrome: ${Math.round(chrome.used)}px of ${chrome.vh}px`)
    expect(chrome.used, `pinned chrome uses ${Math.round(chrome.used)}px of ${chrome.vh}px`).toBeLessThan(chrome.vh * 0.3)
  })
})
