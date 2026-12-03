/**
 * e2e/fill-source.spec.ts
 *
 * Which day an empty day is offered to be filled from (domain/fillSource.ts):
 * the same weekday last week first, yesterday second, and when neither has
 * anything, the last day that does. What a fill copies is pinned by
 * fill-from-yesterday.spec.ts; this file is only about which day.
 *
 * It also pins the list's Add button: on a phone the keyboard's return key
 * must not be the only way to enter a task.
 */

import { expect, test, type Page } from '@playwright/test'
import { PHONE } from './helpers/mobile'

/** Seeds one Top 3 task and one list task on each of the given days before today. */
function seed(page: Page, daysAgo: number[]) {
  return page.addInitScript((daysAgo) => {
    const local = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const now = new Date()
    window.sessionStorage.setItem('deepblock_guest_session', '1')
    window.localStorage.setItem('deepblock_tour_done', '1')
    if (window.sessionStorage.getItem('_pw_fill_source_seeded')) return
    window.sessionStorage.setItem('_pw_fill_source_seeded', '1')
    const days: Record<string, unknown> = {}
    for (const ago of daysAgo) {
      const iso = local(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago, 12))
      days[iso] = {
        date: iso,
        tasks: [
          { id: `top-${ago}`, title: `Top from ${ago} days ago`, sectionId: 'mustDo', date: iso, isDone: true },
          { id: `list-${ago}`, title: `List from ${ago} days ago`, sectionId: 'highPriority', date: iso, isDone: false },
        ],
        habitCompletions: {},
        deepWorkSessions: [],
      }
    }
    window.localStorage.setItem('deepblock_state_v1', JSON.stringify({ version: 1, state: { days } }))
  }, daysAgo)
}

async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('[data-tour="date-nav"]')).toBeVisible({ timeout: 40_000 })
}

function todayTitles(page: Page) {
  return page.evaluate(() => {
    const d = new Date()
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const days = JSON.parse(window.localStorage.getItem('deepblock_state_v1') ?? '{}').state?.days ?? {}
    return ((days[iso]?.tasks ?? []) as Array<{ title: string; isDone: boolean }>).map((t) => `${t.title}:${t.isDone}`)
  })
}

const fillButtons = (page: Page) => page.getByRole('button', { name: /^Fill from / })
const weekdayOf = (daysAgo: number) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date(Date.now() - daysAgo * 86_400_000))

test.describe('which day a fill comes from', () => {
  test('same weekday last week comes first, yesterday second', async ({ page }) => {
    await seed(page, [1, 3, 7])
    await open(page)

    await expect(fillButtons(page)).toHaveCount(2)
    await expect(fillButtons(page).nth(0)).toHaveText(`Fill from last ${weekdayOf(7)}`)
    await expect(fillButtons(page).nth(1)).toHaveText('Fill from yesterday')

    await fillButtons(page).nth(0).click()
    await expect.poll(() => todayTitles(page)).toEqual(['Top from 7 days ago:false', 'List from 7 days ago:false'])
    // The list is no longer empty, so the offer is gone.
    await expect(fillButtons(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Undo/ })).toBeVisible()
  })

  test('yesterday alone when last week has nothing', async ({ page }) => {
    await seed(page, [1, 3])
    await open(page)
    await expect(fillButtons(page)).toHaveCount(1)
    await expect(fillButtons(page)).toHaveText('Fill from yesterday')
  })

  test('with nothing yesterday or last week, the last day that has tasks', async ({ page }) => {
    await seed(page, [5, 9])
    await open(page)

    await expect(fillButtons(page)).toHaveCount(1)
    // "Fill from Sat 28 Nov": a weekday and a date, never "yesterday" or "last".
    await expect(fillButtons(page)).not.toHaveText(/yesterday|last /)
    await fillButtons(page).click()
    await expect.poll(() => todayTitles(page)).toEqual(['Top from 5 days ago:false', 'List from 5 days ago:false'])
  })

  test('the same weekday two weeks back is not "last week": yesterday alone', async ({ page }) => {
    await seed(page, [1, 14])
    await open(page)
    await expect(fillButtons(page)).toHaveCount(1)
    await expect(fillButtons(page)).toHaveText('Fill from yesterday')
  })

  test('no earlier day with tasks: nothing is offered', async ({ page }) => {
    await seed(page, [])
    await open(page)
    await expect(fillButtons(page)).toHaveCount(0)
  })
})

test.describe('adding a task on a phone', () => {
  test.use({ ...PHONE })

  test('the list field has an Add button, and tapping it adds the task', async ({ page }) => {
    await seed(page, [])
    await open(page)

    const field = page.getByPlaceholder('Add a task')
    const add = page.getByRole('button', { name: 'Add task', exact: true })
    await expect(add).toBeVisible()
    await expect(add).toBeDisabled()
    await expect(field).toHaveAttribute('enterkeyhint', 'done')

    await field.fill('Write the report 45m')
    await expect(add).toBeEnabled()
    await add.tap()

    await expect.poll(() => todayTitles(page)).toEqual(['Write the report:false'])
    await expect(field).toHaveValue('')
    const box = await add.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    expect(box!.width).toBeGreaterThanOrEqual(44)
  })

  test('return on the keyboard still adds', async ({ page }) => {
    await seed(page, [])
    await open(page)
    await page.getByPlaceholder('Add a task').fill('Second way in')
    await page.keyboard.press('Enter')
    await expect.poll(() => todayTitles(page)).toEqual(['Second way in:false'])
  })
})
