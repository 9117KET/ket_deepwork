/**
 * e2e/priority-list.spec.ts
 *
 * Today's one list (F2, 9 Dec 2026): a Top 3, then High, Medium and Low under
 * thin labels, and the rule that the first three are the Top 3, always.
 * Dragging past a label changes a task's priority (mouse, finger on the
 * handle); the ⋮ sheet and menu offer Priority; Alt+Arrow moves within a
 * group and says so; a delete promotes the next task, and Undo puts the whole
 * day back. Record: docs/features/2026-12-09-one-priority-list.md.
 *
 * Touches go through CDP (`Input.dispatchTouchEvent`), Chromium's real input
 * pipeline, as in touch-reorder.spec.ts.
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { PHONE, undersizedTouchTargets } from './helpers/mobile'

type Seed = { id: string; title: string; sectionId: string; parentId?: string; isDone?: boolean; durationMinutes?: number }

/** The rule already holds: three in the Top 3, two in High, one in Medium, Low empty. */
const DAY: Seed[] = [
  { id: 'T1', title: 'Tone', sectionId: 'mustDo' },
  { id: 'T2', title: 'Ttwo', sectionId: 'mustDo' },
  { id: 'T3', title: 'Tthree', sectionId: 'mustDo' },
  { id: 'H1', title: 'Hone', sectionId: 'highPriority', durationMinutes: 90 },
  { id: 'H2', title: 'Htwo', sectionId: 'highPriority' },
  { id: 'M1', title: 'Mone', sectionId: 'mediumPriority' },
]

function seed(page: Page, tasks: Seed[]) {
  return page.addInitScript((tasks) => {
    const d = new Date()
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    window.sessionStorage.setItem('deepblock_guest_session', '1')
    window.localStorage.setItem('deepblock_tour_done', '1')
    window.sessionStorage.setItem('review_reminder_dismissed_monthly', '1')
    window.sessionStorage.setItem('review_reminder_dismissed_weekly', '1')
    window.sessionStorage.setItem(`shutdown_reminder_shown_${iso}`, '1')
    // Seed once: a reload must keep what the test did.
    if (window.localStorage.getItem('deepblock_state_v1')) return
    window.localStorage.setItem(
      'deepblock_state_v1',
      JSON.stringify({
        version: 1,
        state: {
          days: {
            [iso]: {
              date: iso,
              tasks: (tasks as Seed[]).map((t) => ({ isDone: false, ...t, date: iso })),
              habitCompletions: {},
              deepWorkSessions: [
                // Worked minutes against H1: a move must never touch them.
                {
                  id: 'dw-1',
                  label: 'Hone',
                  durationMinutes: 45,
                  taskId: 'H1',
                  startedAt: new Date(d.getTime() - 3_600_000).toISOString(),
                  finishedAt: new Date(d.getTime() - 900_000).toISOString(),
                },
              ],
            },
          },
        },
      }),
    )
  }, tasks)
}

async function open(page: Page, firstTitle = 'Tone') {
  await page.goto('/')
  await expect(page.locator('[data-tour="date-nav"]')).toBeVisible({ timeout: 40_000 })
  await expect(page.getByText(firstTitle, { exact: true }).first()).toBeVisible()
}

/** Today as stored. */
function readDay(page: Page) {
  return page.evaluate(() => {
    const d = new Date()
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const day = JSON.parse(window.localStorage.getItem('deepblock_state_v1') ?? '{}').state?.days?.[iso]
    return {
      tasks: (day?.tasks ?? []) as { id: string; title: string; sectionId: string; parentId?: string }[],
      sessions: (day?.deepWorkSessions ?? []) as unknown[],
    }
  })
}

/** The list as the screen shows it: group → root ids. */
async function list(page: Page) {
  const { tasks } = await readDay(page)
  const of = (s: string) => tasks.filter((t) => t.sectionId === s && !t.parentId).map((t) => t.id)
  return { top3: of('mustDo'), high: of('highPriority'), medium: of('mediumPriority'), low: of('lowPriority') }
}

const label = (page: Page, group: string) => page.locator(`[data-group-label="${group}"]`)
const handle = (page: Page, title: string) => page.getByRole('button', { name: `Drag to move ${title}`, exact: true })
const row = (page: Page, id: string) => page.locator(`[data-task-id="${id}"]`).first()

async function point(loc: Locator, yFraction = 0.5, xFraction = 0.5) {
  const box = await loc.boundingBox()
  if (!box) throw new Error('not visible')
  return { x: Math.round(box.x + box.width * xFraction), y: Math.round(box.y + box.height * yFraction) }
}

/** A mouse drag with HTML5 drag and drop, held over the target before the drop. */
async function mouseDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, during?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 0; i < 6; i++) {
    await page.mouse.move(to.x, to.y, { steps: 2 })
    await page.waitForTimeout(40)
  }
  if (during) await during()
  await page.mouse.up()
  await page.waitForTimeout(300)
}

/** A finger from a handle (lifts at once) to a point, then up. */
async function fingerDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, during?: () => Promise<void>) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  await page.waitForTimeout(60)
  const steps = 12
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(from.x + ((to.x - from.x) * i) / steps)
    const y = Math.round(from.y + ((to.y - from.y) * i) / steps)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
    await page.waitForTimeout(16)
  }
  await page.waitForTimeout(80)
  if (during) await during()
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(300)
}

test.describe('desktop 1280x900', () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false })

  test('one list under one heading, four labels always shown, ranks on the Top 3', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    const section = page.locator('section').filter({ has: page.getByRole('heading', { name: "Today's list", level: 2 }) })
    await expect(section).toHaveCount(1)
    for (const name of ['Top 3', 'High', 'Medium', 'Low']) {
      await expect(section.getByRole('heading', { name, exact: true, level: 3 })).toBeVisible()
    }
    // The empty group is a quiet drop zone, not a missing label.
    await expect(section.getByText('Nothing low today. Drop a task here.')).toBeVisible()
    await expect(label(page, 'mustDo')).toContainText('0 of 3 done')
    await expect(label(page, 'highPriority')).toContainText('~1h30 left')
    // Ranks 1 to 3 on the Top 3 rows only.
    await expect(page.locator('[data-rank]')).toHaveText(['1', '2', '3'])
    await expect(page.getByPlaceholder(/^Add a task \(goes to /)).toBeVisible()
    // The old card and its own add are gone.
    await expect(page.getByRole('button', { name: '+ Add', exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toHaveCount(0)
  })

  test('a mouse drag past the Medium label makes it Medium, and Undo puts it back', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    const before = await readDay(page)
    const from = await point(handle(page, 'Htwo'))
    // Lower half of Mone: below the Medium label, after Mone.
    const to = await point(page.getByText('Mone', { exact: true }), 0.8)
    await mouseDrag(page, from, to, async () => {
      await expect(page.locator('[data-drop-label]')).toHaveText('Drop to make it Medium')
    })
    await expect.poll(() => list(page)).toEqual({ top3: ['T1', 'T2', 'T3'], high: ['H1'], medium: ['M1', 'H2'], low: [] })
    await expect(page.getByText('Moved to Medium.')).toBeAttached()
    // Worked minutes are sacred: a move never touches a session.
    expect((await readDay(page)).sessions).toEqual(before.sessions)

    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
    await expect.poll(async () => (await readDay(page)).tasks).toEqual(before.tasks)
  })

  test('a drop on a label puts the task at the top of that group', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    await mouseDrag(page, await point(handle(page, 'Hone')), await point(label(page, 'mediumPriority')))
    await expect.poll(() => list(page)).toEqual({ top3: ['T1', 'T2', 'T3'], high: ['H2'], medium: ['H1', 'M1'], low: [] })
  })

  test('a fourth task dropped into the Top 3 pushes the third to the top of High', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    // Upper half of Tone: the top of the Top 3.
    await mouseDrag(page, await point(handle(page, 'Hone')), await point(page.getByText('Tone', { exact: true }), 0.2))
    await expect.poll(() => list(page)).toEqual({ top3: ['H1', 'T1', 'T2'], high: ['T3', 'H2'], medium: ['M1'], low: [] })
    await expect(page.getByText('Top 3 is full. Move one out first.')).toHaveCount(0)
  })

  test('Alt+ArrowDown moves within the group and says where', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    const grip = handle(page, 'Hone')
    await grip.focus()
    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(async () => (await list(page)).high).toEqual(['H2', 'H1'])
    await expect(page.getByText('Moved down. 2 of 2 in High.')).toBeAttached()
    // The last of High does not fall into Medium.
    await page.keyboard.press('Alt+ArrowDown')
    await expect(page.getByText('Already last. 2 of 2 in High.')).toBeAttached()
    expect(await list(page)).toEqual({ top3: ['T1', 'T2', 'T3'], high: ['H2', 'H1'], medium: ['M1'], low: [] })
  })

  test('the ⋮ menu offers Priority as four radio items, keyboard reachable, and Undo takes it back', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    const before = await readDay(page)
    await handle(page, 'Mone').focus()
    await page.keyboard.press('Enter')
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: 'Move to Top 3' })).toHaveCount(0)
    await expect(menu.getByRole('menuitemradio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true')
    await expect(menu.getByText('Top 3 moves “Tthree” down to the top of High.')).toBeVisible()
    await menu.getByRole('menuitemradio', { name: 'Top 3' }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => list(page)).toEqual({ top3: ['T1', 'T2', 'M1'], high: ['T3', 'H1', 'H2'], medium: [], low: [] })
    await expect(page.getByText('Moved “Mone” to Top 3')).toBeVisible()
    // One priority change, one Undo, and the day is exactly as it was.
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
    await expect.poll(async () => (await readDay(page)).tasks).toEqual(before.tasks)
    expect((await readDay(page)).sessions).toEqual(before.sessions)
  })

  test('deleting a Top 3 task promotes the top of High; Undo restores the day exactly', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    const before = await readDay(page)
    await handle(page, 'Ttwo').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menu').getByRole('menuitem', { name: 'Delete' }).click()
    await expect.poll(() => list(page)).toEqual({ top3: ['T1', 'T3', 'H1'], high: ['H2'], medium: ['M1'], low: [] })
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
    await expect.poll(async () => (await readDay(page)).tasks).toEqual(before.tasks)
    expect((await readDay(page)).sessions).toEqual(before.sessions)
  })

  test('adding on an empty day fills the Top 3 first, then High', async ({ page }) => {
    await seed(page, [{ id: 'am', title: 'Stretch', sectionId: 'morningRoutine' }])
    await open(page, 'Stretch')
    const add = page.getByPlaceholder(/^Add a task \(goes to /)
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      await add.fill(title)
      await add.press('Enter')
      await expect(page.getByText(title, { exact: true })).toBeVisible()
    }
    const { tasks } = await readDay(page)
    const titles = (s: string) => tasks.filter((t) => t.sectionId === s).map((t) => t.title)
    expect(titles('mustDo')).toEqual(['One', 'Two', 'Three'])
    expect(titles('highPriority')).toEqual(['Four'])
    // The older day's morning section is untouched, and still shown.
    expect(titles('morningRoutine')).toEqual(['Stretch'])
  })

  test('the list fills three at a time: Top 3, High, Medium, Low, then Low again', async ({ page }) => {
    await seed(page, [{ id: 'am', title: 'Stretch', sectionId: 'morningRoutine' }])
    await open(page, 'Stretch')
    const add = page.getByPlaceholder(/^Add a task \(goes to /)
    const expectedHint = ['Top 3', 'Top 3', 'Top 3', 'High', 'High', 'High', 'Medium', 'Medium', 'Medium', 'Low', 'Low', 'Low', 'Low']
    const titles13 = expectedHint.map((_, i) => `Job ${i + 1}`)
    for (const [i, title] of titles13.entries()) {
      // The field says where the next task will go before it is typed.
      await expect(page.getByPlaceholder(`Add a task (goes to ${expectedHint[i]})`, { exact: true })).toBeVisible()
      await add.fill(title)
      await add.press('Enter')
      await expect(page.getByText(title, { exact: true })).toBeVisible()
    }
    const { tasks } = await readDay(page)
    const of = (sec: string) => tasks.filter((t) => t.sectionId === sec && !t.parentId).map((t) => t.title)
    expect({ top3: of('mustDo'), high: of('highPriority'), medium: of('mediumPriority'), low: of('lowPriority') }).toEqual({
      top3: ['Job 1', 'Job 2', 'Job 3'],
      high: ['Job 4', 'Job 5', 'Job 6'],
      medium: ['Job 7', 'Job 8', 'Job 9'],
      low: ['Job 10', 'Job 11', 'Job 12', 'Job 13'],
    })
  })

  test('opening a day planned before the rule rewrites nothing', async ({ page }) => {
    // One Top 3 task and three in High: not the rule's shape.
    await seed(page, [
      { id: 'T1', title: 'Tone', sectionId: 'mustDo' },
      { id: 'H1', title: 'Hone', sectionId: 'highPriority' },
      { id: 'H2', title: 'Htwo', sectionId: 'highPriority' },
      { id: 'L1', title: 'Lone', sectionId: 'lowPriority' },
    ])
    await open(page)
    const stored = await page.evaluate(() => window.localStorage.getItem('deepblock_state_v1'))
    await page.waitForTimeout(1500)
    await page.reload()
    await expect(page.getByText('Lone', { exact: true })).toBeVisible()
    expect(await list(page)).toEqual({ top3: ['T1'], high: ['H1', 'H2'], medium: [], low: ['L1'] })
    expect(JSON.parse((await page.evaluate(() => window.localStorage.getItem('deepblock_state_v1')))!).state.days).toEqual(
      JSON.parse(stored!).state.days,
    )
    // Ticking is not an edit of the list: still nothing moves.
    await page.getByRole('checkbox', { name: 'Htwo' }).check()
    expect(await list(page)).toEqual({ top3: ['T1'], high: ['H1', 'H2'], medium: [], low: ['L1'] })
  })
})

/** Review round 1: a day of only three tasks, so all three are the Top 3. */
const THREE: Seed[] = DAY.slice(0, 3)
const HELD = 'Still in the Top 3. With three tasks or fewer, every task is in the Top 3.'

test.describe('review round 1, desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false })

  test('with three tasks, sending a Top 3 task to High says why it stays, and moves nothing', async ({ page }) => {
    await seed(page, THREE)
    await open(page)
    const before = await readDay(page)
    await handle(page, 'Tone').focus()
    await page.keyboard.press('Enter')
    const menu = page.getByRole('menu')
    await expect(menu.getByText('With three tasks or fewer, every task is in the Top 3.')).toBeVisible()
    await menu.getByRole('menuitemradio', { name: 'High' }).click()
    await expect(page.getByRole('status').filter({ hasText: HELD })).toBeVisible()
    expect((await readDay(page)).tasks).toEqual(before.tasks)
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  })

  test('with three tasks, dropping a Top 3 task on the Low label says why it stays', async ({ page }) => {
    await seed(page, THREE)
    await open(page)
    const before = await readDay(page)
    await mouseDrag(page, await point(handle(page, 'Tone')), await point(label(page, 'lowPriority')))
    await expect(page.getByRole('status').filter({ hasText: HELD })).toBeVisible()
    expect((await readDay(page)).tasks).toEqual(before.tasks)
  })

  test('a High task pulled into a short Top 3 is announced as moved to the Top 3', async ({ page }) => {
    // An older day the rule never ran on: a free seat, and H1 in High.
    await seed(page, [DAY[0]!, DAY[1]!, DAY[3]!])
    await open(page)
    await handle(page, 'Hone').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menu').getByRole('menuitemradio', { name: 'Medium' }).click()
    await expect.poll(() => list(page)).toEqual({ top3: ['T1', 'T2', 'H1'], high: [], medium: [], low: [] })
    await expect(page.getByText('Moved to Top 3.', { exact: true })).toBeAttached()
  })

  test('Add task below the third Top 3 row keeps the new task there; the old third goes to the top of High', async ({ page }) => {
    // Above a row, display order already seated the new task; below the third
    // row it used to fall straight to High.
    await seed(page, DAY)
    await open(page)
    await handle(page, 'Tthree').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Add task below', exact: true }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByLabel('Title').fill('Fresh')
    await sheet.getByLabel('Title').press('Enter')
    await expect.poll(async () => (await readDay(page)).tasks.length).toBe(7)
    const { tasks } = await readDay(page)
    const fresh = tasks.find((t) => t.title === 'Fresh')!.id
    expect(await list(page)).toEqual({ top3: ['T1', 'T2', fresh], high: ['T3', 'H1', 'H2'], medium: ['M1'], low: [] })
  })
})

test.describe('review round 1, phone', () => {
  test.use(PHONE)

  test('with three tasks, the sheet says why, and choosing Low says it again', async ({ page }) => {
    await seed(page, THREE)
    await open(page)
    await row(page, 'T1').getByRole('button', { name: 'Task options' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByText('With three tasks or fewer, every task is in the Top 3.')).toBeVisible()
    await sheet.getByRole('button', { name: 'Low', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: HELD })).toBeVisible()
    expect((await list(page)).top3).toEqual(['T1', 'T2', 'T3'])
  })
})

test.describe('phone 390', () => {
  test.use(PHONE)

  test('a finger drag from the handle onto the empty Low label makes it Low', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    await label(page, 'lowPriority').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const from = await point(handle(page, 'Hone'))
    const to = await point(label(page, 'lowPriority'))
    await fingerDrag(page, from, to, async () => {
      await expect(page.locator('[data-group-label="lowPriority"] + div')).toContainText('Drop to make it Low')
    })
    await expect.poll(() => list(page)).toEqual({ top3: ['T1', 'T2', 'T3'], high: ['H2'], medium: ['M1'], low: ['H1'] })
  })

  test('Priority from the phone sheet: four 44px choices, the current one pressed', async ({ page }) => {
    await seed(page, DAY)
    await open(page)
    await row(page, 'H2').getByRole('button', { name: 'Task options' }).click()
    const sheet = page.getByTestId('task-action-sheet')
    await expect(sheet.getByRole('group', { name: 'Priority' })).toBeVisible()
    for (const name of ['Top 3', 'High', 'Medium', 'Low']) {
      const b = sheet.getByRole('button', { name, exact: true })
      const box = (await b.boundingBox())!
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.width).toBeGreaterThanOrEqual(44)
      await expect(b).toHaveAttribute('aria-pressed', name === 'High' ? 'true' : 'false')
    }
    await expect(sheet.getByText('Top 3 moves “Tthree” down to the top of High.')).toBeVisible()
    await expect(sheet.getByRole('menuitem', { name: /Move to (Top 3|Tasks)/ })).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Low', exact: true }).click()
    await expect.poll(() => list(page)).toEqual({ top3: ['T1', 'T2', 'T3'], high: ['H1'], medium: ['M1'], low: ['H2'] })
    await expect(page.getByText('Moved to Low.')).toBeAttached()

    // Out of the Top 3 to High: it stays where it was sent, the next one moves up.
    await row(page, 'T1').getByRole('button', { name: 'Task options' }).click()
    await expect(sheet.getByRole('button', { name: 'Top 3', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(sheet.getByText(/down to the top of High/)).toHaveCount(0)
    await sheet.getByRole('button', { name: 'High', exact: true }).click()
    await expect.poll(() => list(page)).toEqual({ top3: ['T2', 'T3', 'H1'], high: ['T1'], medium: ['M1'], low: ['H2'] })
  })
})

for (const width of [280, 390, 1280]) {
  test.describe(`the list at ${width}px`, () => {
    const coarse = width < 1000
    test.use(
      coarse
        ? { ...PHONE, viewport: { width, height: width === 280 ? 653 : 844 } }
        : { viewport: { width, height: 900 }, isMobile: false, hasTouch: false },
    )

    test('labels and rows fit, and every control is thumb-sized on touch', async ({ page }) => {
      await seed(page, DAY)
      await open(page)
      await page.evaluate(() => document.fonts.ready)
      for (const name of ['Top 3', 'High', 'Medium', 'Low']) {
        await expect(page.getByRole('heading', { name, exact: true, level: 3 })).toBeVisible()
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      // Review round 1: every checkbox of the list sits in one column, Top 3
      // or not.
      const xs: number[] = []
      for (const name of ['Tone', 'Ttwo', 'Hone', 'Htwo', 'Mone']) {
        xs.push(Math.round((await page.getByRole('checkbox', { name, exact: true }).first().boundingBox())!.x))
      }
      expect(new Set(xs).size, `checkbox x at ${width}px: ${xs.join(', ')}`).toBe(1)
      if (coarse) {
        const list = page.locator('section').filter({ has: page.getByRole('heading', { name: "Today's list" }) })
        // Only the list's controls are measured here; the rest of Today has
        // its own gates. A row's title is a second way to its sheet (the ⋮
        // is the 44px one), and at 280px every title is narrow, so titles
        // are held to a different rule below.
        const small = (await undersizedTouchTargets(page)).filter((t) => !t.html.includes('aria-haspopup="dialog" class="flex min-h-11 min-w-0 flex-1'))
        const inList = await list.evaluate((el, small) => small.filter((s) => el.innerHTML.includes(s.html.slice(0, 60))), small)
        expect(inList, JSON.stringify(inList, null, 2)).toEqual([])
        // Every row of the list keeps the rank column (16px and a 4px gap), so
        // a Top 3 title is as wide as a High one. Under 360px the column goes
        // from every row and the rank moves into the Top 3 title instead.
        const titleWidth = async (id: string) =>
          (await row(page, id).locator('button[aria-haspopup="dialog"].flex-1').first().boundingBox())!.width
        const lost = (await titleWidth('H2')) - (await titleWidth('T2'))
        expect(Math.round(lost)).toBe(0)
        await expect(row(page, 'T2').locator('[data-rank]')).toBeVisible({ visible: width >= 360 })
        const inline = await row(page, 'T2')
          .locator('[data-rank-inline]')
          .evaluate((el) => getComputedStyle(el, '::before').content)
        // Under 360px the rank is drawn with an empty alternative text
        // (`content: attr() / ""`), so it never joins the title's accessible name.
        if (width < 360) expect(inline).toMatch(/^"2" \/ ""$|^attr\(data-rank-inline\) \/ ""$/)
        else expect(inline, 'no ::before at all from 360px, not even an empty one with a margin').toBe('none')
        await expect(row(page, 'T2').getByRole('button', { name: 'Ttwo', exact: true })).toHaveCount(1)
        for (const id of ['T1', 'H1', 'M1']) {
          const h = (await row(page, id).locator('[data-drag-handle]').first().boundingBox())!
          expect(h.width).toBeGreaterThanOrEqual(44)
          expect(h.height).toBeGreaterThanOrEqual(44)
        }
      }
    })
  })
}
