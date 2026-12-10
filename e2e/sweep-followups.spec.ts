/**
 * e2e/sweep-followups.spec.ts
 *
 * Pins three fixes from the 3 Dec 2026 scenario sweep:
 *  - a Top 3 item keeps its subtasks in view, and they can be ticked there;
 *  - a new guest starts with no habits and is offered suggestions;
 *  - someone who ticked the old default habits without saving a list keeps them.
 */
import { expect, test, type Page } from '@playwright/test'

const iso = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

async function seed(page: Page, day: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const today = iso()
  await page.addInitScript(
    ({ today, day, extra }) => {
      window.sessionStorage.setItem('deepblock_guest_session', '1')
      window.localStorage.setItem('deepblock_tour_done', '1')
      // Seed once: the init script runs again on every navigation.
      if (window.sessionStorage.getItem('_pw_sweep_seeded')) return
      window.sessionStorage.setItem('_pw_sweep_seeded', '1')
      window.localStorage.setItem(
        'deepblock_state_v1',
        JSON.stringify({
          version: 1,
          state: { days: { [today]: { date: today, tasks: [], deepWorkSessions: [], habitCompletions: {}, ...day } }, ...extra },
        }),
      )
    },
    { today, day, extra },
  )
}

test('a Top 3 item shows its subtasks as rows of the list, and they can be ticked there', async ({ page }) => {
  const today = iso()
  await seed(page, {
    tasks: [
      { id: 'p', title: 'Ship the release', isDone: false, sectionId: 'mustDo', date: today },
      { id: 's1', title: 'Write the notes', isDone: false, sectionId: 'mustDo', date: today, parentId: 'p' },
      { id: 's2', title: 'Tag the build', isDone: false, sectionId: 'mustDo', date: today, parentId: 'p' },
    ],
  })
  await page.goto('/')
  // Since the one priority list (9 Dec 2026) the Top 3 rows are full rows,
  // and their subtasks sit under them in the Top 3 group like anywhere else.
  const top3 = page.locator('[data-list-group="mustDo"]')
  await expect(top3.getByRole('checkbox')).toHaveCount(3)
  await top3.getByRole('checkbox', { name: 'Write the notes' }).check()
  await expect(top3.getByRole('checkbox', { name: 'Write the notes' })).toBeChecked()
  const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem('deepblock_state_v1')!).state)
  const day = stored.days[today]
  expect(day.tasks.find((t: { id: string }) => t.id === 's1').isDone).toBe(true)
  expect(day.tasks.find((t: { id: string }) => t.id === 's2').isDone).toBe(false)
})

test('a new guest has no habits and can add a suggested one', async ({ page }) => {
  await seed(page, {})
  await page.goto('/')
  await expect(page.getByText('Gym', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Add your first habit' }).first().click()
  await page.getByRole('button', { name: 'Add habit: Exercise' }).click()
  await expect(page.getByRole('button', { name: 'Add habit: Exercise' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem('deepblock_state_v1')!).state)
  expect(stored.habitDefinitions.map((h: { label: string }) => h.label)).toEqual(['Exercise'])
})

test('ticks on the old default habits keep that list', async ({ page }) => {
  await seed(page, { habitCompletions: { 'habit-gym': true } })
  await page.goto('/')
  await expect(page.getByText('Gym', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add your first habit' })).toHaveCount(0)
})
