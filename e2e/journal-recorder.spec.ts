/**
 * e2e/journal-recorder.spec.ts
 *
 * The recorder sheet, driven for real with Chromium's fake microphone, on the
 * dev-only harness `/dev/recorder` (RecordSheet over an in-memory outbox, no
 * server, guest-safe). The harness prints the outbox's metadata, never its
 * audio, so the test can read what the device would keep.
 *
 * Then the record button on Today, forced on with the dev-only flag
 * `localStorage.deepblock_dev_journal = "1"` (no server is called with it):
 * at three phone shapes it must never cover the tab bar, the last task row's
 * controls or the undo toast.
 */

import { test, expect, type Page, type Locator } from '@playwright/test'
import { PHONE, seedRichDay, undersizedTouchTargets } from './helpers/mobile'

test.use({
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
})

interface DumpItem {
  clientId: string
  state: string
  chunkCount: number
  mimeType: string
  cutShort: boolean
  durationSec: number
}

async function outboxDump(page: Page): Promise<DumpItem[]> {
  const text = await page.getByTestId('outbox-dump').textContent()
  return JSON.parse(text || '[]') as DumpItem[]
}

async function openHarness(page: Page, query = '') {
  await page.goto(`/dev/recorder${query}`)
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  return sheet
}

test.describe('the recorder sheet', () => {
  test('opens on Quick capture; a mode shows its prompts; minutes left before Start', async ({ page }) => {
    const sheet = await openHarness(page, '?left=1680')
    await expect(sheet.getByRole('heading', { name: 'New journal entry' })).toBeVisible()
    await expect(sheet.getByText('28 min left today')).toBeVisible()
    const group = sheet.getByRole('radiogroup')
    await expect(group.getByRole('radio')).toHaveCount(5)
    await expect(group.getByRole('radio', { name: 'Quick capture' })).toHaveAttribute('aria-checked', 'true')
    await group.getByRole('radio', { name: 'When I slipped' }).click()
    await expect(group.getByRole('radio', { name: 'When I slipped' })).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.getByText('What was in my control, and what was not?')).toBeVisible()
    // Arrow keys move the choice, as a radio group should.
    await page.keyboard.press('ArrowRight')
    await expect(group.getByRole('radio', { name: 'Work review' })).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.getByText("What is tomorrow's first step?")).toBeVisible()
  })

  test('at zero minutes left, Start is off and Write instead is offered', async ({ page }) => {
    const sheet = await openHarness(page, '?left=0')
    await expect(sheet.getByRole('button', { name: 'Start recording' })).toBeDisabled()
    await expect(sheet.getByText(/only be transcribed then/)).toBeVisible()
    await sheet.getByRole('button', { name: 'Write instead' }).click()
    await expect(page.getByTestId('harness-note')).toHaveText('Write instead chosen')
  })

  test('Start shows a running timer; Stop saves one complete WebM item with audio in it', async ({ page }) => {
    const sheet = await openHarness(page)
    await sheet.getByRole('button', { name: 'Start recording' }).click()
    const timer = sheet.getByRole('timer')
    await expect(timer).toBeVisible()
    await expect(sheet.getByRole('heading', { name: 'Recording' })).toBeVisible()
    await expect(timer).toHaveText('0:02', { timeout: 6000 })
    // The prompts stay, the choice does not.
    await expect(sheet.getByRole('radiogroup')).toHaveCount(0)
    // The item exists while recording: created before the recorder started.
    const during = await outboxDump(page)
    expect(during).toHaveLength(1)
    expect(during[0]!.state).toBe('recording')

    await sheet.getByRole('button', { name: 'Stop' }).click()
    // True at that moment: on the device, and about to be sent. Never "Transcribing" before any upload.
    await expect(sheet.getByText(/^Saved on this device\. (Sending…|It will be sent when you’re back online\.)$/)).toBeVisible()
    await expect(sheet.getByText(/Transcrib/)).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'Open journal' })).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Done' })).toBeVisible()

    const items = await outboxDump(page)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ state: 'complete', cutShort: false })
    expect(items[0]!.chunkCount).toBeGreaterThanOrEqual(1)
    expect(items[0]!.mimeType.startsWith('audio/webm')).toBe(true)
    expect(items[0]!.durationSec).toBeGreaterThanOrEqual(2)
  })

  test('Escape while recording stops and saves, never discards', async ({ page }) => {
    const sheet = await openHarness(page)
    await sheet.getByRole('button', { name: 'Start recording' }).click()
    await expect(sheet.getByRole('timer')).toHaveText('0:01', { timeout: 5000 })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect
      .poll(async () => (await outboxDump(page))[0]?.state, { timeout: 5000 })
      .toBe('complete')
    const items = await outboxDump(page)
    expect(items).toHaveLength(1)
    expect(items[0]!.chunkCount).toBeGreaterThanOrEqual(1)
  })

  test('with the microphone refused, the sheet says so and offers Write instead', async ({ page }) => {
    // A real "Block" cannot be clicked in headless Chromium; the browser's own
    // refusal is what getUserMedia rejects with, so that is what is stubbed.
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
    })
    const sheet = await openHarness(page)
    await sheet.getByRole('button', { name: 'Start recording' }).click()
    await expect(sheet.getByRole('heading', { name: 'Microphone blocked' })).toBeVisible()
    await expect(sheet.getByText(/wasn’t allowed to use the microphone\. Allow it in your browser’s settings/)).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Write instead' })).toBeVisible()
    expect(await outboxDump(page)).toEqual([])
  })

  test('without MediaRecorder: "This browser can\'t record audio"', async ({ page }) => {
    await page.addInitScript(() => {
      // @ts-expect-error: removing it is the point
      delete window.MediaRecorder
    })
    const sheet = await openHarness(page)
    await sheet.getByRole('button', { name: 'Start recording' }).click()
    await expect(sheet.getByText('This browser can’t record audio.')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Write instead' })).toBeVisible()
  })

  test('on a phone: focus is trapped and every control is at least 44px, before and while recording', async ({ browser }) => {
    const context = await browser.newContext({ ...PHONE })
    const page = await context.newPage()
    const sheet = await openHarness(page)
    await expect(sheet).toHaveAttribute('aria-modal', 'true')

    const inSheet = () => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))
    expect(await inSheet(), 'focus did not move into the sheet').toBe(true)
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab')
      expect(await inSheet(), `Tab #${i + 1} left the sheet`).toBe(true)
    }
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Shift+Tab')
      expect(await inSheet(), `Shift+Tab #${i + 1} left the sheet`).toBe(true)
    }
    expect(await page.evaluate(() => document.getElementById('root')?.hasAttribute('inert'))).toBe(true)
    expect(await undersizedTouchTargets(page)).toEqual([])

    await sheet.getByRole('button', { name: 'Start recording' }).click()
    await expect(sheet.getByRole('timer')).toBeVisible()
    expect(await undersizedTouchTargets(page)).toEqual([])
    await sheet.getByRole('button', { name: 'Stop' }).click()
    await expect(sheet.getByText(/^Saved on this device\./)).toBeVisible()
    expect(await undersizedTouchTargets(page)).toEqual([])
    await context.close()
  })

  test('where the browser cannot keep a recording, it says so and offers Write instead, and records nothing', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __gumCalls: number }
      w.__gumCalls = 0
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = (c) => {
        w.__gumCalls += 1
        return real(c)
      }
    })
    const sheet = await openHarness(page, '?store=none')
    await sheet.getByRole('button', { name: 'Start recording' }).click()
    await expect(sheet.getByText('This browser can’t keep a recording on this device, so recording is off here.')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Write instead' })).toBeVisible()
    // The microphone was never asked for.
    expect(await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls)).toBe(0)
  })

  test('closing the sheet while the microphone is being asked for leaves no recording and no live track', async ({ page }) => {
    // Hold the permission answer until the sheet has closed, then grant it.
    await page.addInitScript(() => {
      const w = window as unknown as { __grant: () => void; __streams: MediaStream[] }
      w.__streams = []
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = (c) =>
        new Promise((resolve, reject) => {
          w.__grant = () =>
            real(c).then((s) => {
              w.__streams.push(s)
              resolve(s)
            }, reject)
        })
    })
    const sheet = await openHarness(page)
    await sheet.getByRole('button', { name: 'Start recording' }).click()
    await expect(sheet.getByRole('button', { name: 'Starting…' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.evaluate(() => (window as unknown as { __grant: () => void }).__grant())
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { __streams: MediaStream[] }).__streams.flatMap((s) => s.getTracks()).map((t) => t.readyState),
        ),
      )
      .toEqual(['ended'])
    await page.waitForTimeout(500)
    expect(await outboxDump(page)).toEqual([])
  })
})

test.describe('the IndexedDB outbox, for real', () => {
  test('a recording is stored in chunks, completed, and reads back whole', async ({ page }) => {
    const sheet = await openHarness(page, '?store=idb')
    await sheet.getByRole('button', { name: 'Start recording' }).click()
    await expect(sheet.getByRole('timer')).toHaveText('0:02', { timeout: 6000 })
    await sheet.getByRole('button', { name: 'Stop' }).click()
    await expect(sheet.getByText(/^Saved on this device\./)).toBeVisible()
    const items = await outboxDump(page)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ state: 'complete', cutShort: false })
    expect(items[0]!.chunkCount).toBeGreaterThanOrEqual(1)
    expect(items[0]!.mimeType.startsWith('audio/webm')).toBe(true)
    await sheet.getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: 'Read back' }).click()
    await expect(page.getByTestId('read-back')).not.toBeEmpty()
    const sizes = JSON.parse((await page.getByTestId('read-back').textContent()) || '[]') as number[]
    expect(sizes).toHaveLength(1)
    expect(sizes[0]).toBeGreaterThan(0)
  })

  test('a reload mid-recording: the item is picked up on load as complete and cut short, at once', async ({ page }) => {
    const sheet = await openHarness(page, '?store=idb')
    await sheet.getByRole('button', { name: 'Start recording' }).click()
    // The first 5-second chunk is on the device.
    await expect.poll(async () => (await outboxDump(page))[0]?.chunkCount ?? 0, { timeout: 12_000 }).toBeGreaterThanOrEqual(1)
    const [live] = await outboxDump(page)
    expect(live!.state).toBe('recording')
    await page.reload()
    // The old tab's Web Lock went with it, so recovery does not wait out the 15-second rule.
    await expect(page.getByTestId('recovery')).toContainText(live!.clientId, { timeout: 5000 })
    const recovery = JSON.parse((await page.getByTestId('recovery').textContent()) || '{}') as { completed: string[] }
    expect(recovery.completed).toEqual([live!.clientId])
    await expect
      .poll(async () => (await outboxDump(page)).find((i) => i.clientId === live!.clientId)?.state)
      .toBe('complete')
    const after = (await outboxDump(page)).find((i) => i.clientId === live!.clientId)!
    expect(after.cutShort).toBe(true)
  })
})

// ── The record button on Today ───────────────────────────────────────────────

const SHOTS = process.env.JOURNAL_SHOTS_DIR

interface Box {
  x: number
  y: number
  width: number
  height: number
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

async function box(locator: Locator): Promise<Box> {
  const b = await locator.boundingBox()
  if (!b) throw new Error('not rendered')
  return b
}

const MIC_SIZES = [
  { name: 'phone 390x844', viewport: { width: 390, height: 844 }, tabBar: true },
  { name: 'Fold cover 280x653', viewport: { width: 280, height: 653 }, tabBar: true },
  { name: 'phone sideways 844x390', viewport: { width: 844, height: 390 }, tabBar: false },
] as const

for (const size of MIC_SIZES) {
  test(`Today's record button covers nothing at ${size.name} with touch`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: size.viewport, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    await seedRichDay(page)
    await page.addInitScript(() => window.localStorage.setItem('deepblock_dev_journal', '1'))
    await page.goto('/')
    await page.evaluate(() => document.fonts.ready)
    const mic = page.getByRole('button', { name: 'Record a journal entry' })
    await expect(mic).toBeVisible()
    const micBox = await box(mic)
    expect(micBox.width).toBeGreaterThanOrEqual(56)
    expect(micBox.height).toBeGreaterThanOrEqual(56)

    const bar = page.getByTestId('mobile-tab-bar')
    if (size.tabBar) {
      await expect(bar).toBeVisible()
      const barBox = await box(bar)
      expect(micBox.y + micBox.height, 'the button reaches into the tab bar').toBeLessThanOrEqual(barBox.y)
    } else {
      await expect(bar).toBeHidden()
    }
    // Inside the viewport, clear of the right edge.
    expect(micBox.x + micBox.width).toBeLessThanOrEqual(size.viewport.width)
    expect(micBox.y + micBox.height).toBeLessThanOrEqual(size.viewport.height)

    // Scrolled to the end, the last controls of the list are all clear of it.
    // Since the one priority list (9 Dec 2026) the list ends with the Low
    // group and the add field, not with a task row, so that field is what
    // sits at the bottom of the day.
    const lastRow = page.locator('form:has(input[name="new-task"])').last()
    await lastRow.scrollIntoViewIfNeeded()
    // Scroll whichever element scrolls the day (the page on a phone, <main> from md), to its end.
    await page.evaluate(() => {
      const main = document.querySelector('main')
      if (main && getComputedStyle(main).overflowY !== 'visible' && main.scrollHeight > main.clientHeight) main.scrollTop = main.scrollHeight
      else window.scrollTo(0, document.documentElement.scrollHeight)
    })
    await page.waitForTimeout(200)
    // Scrolled as far as it goes, the last row is still on screen: the check below is not vacuous.
    const rowBox = await box(lastRow)
    expect(rowBox.y, 'the add field scrolled off the top').toBeGreaterThanOrEqual(0)
    expect(rowBox.y + rowBox.height, 'the add field is below the screen').toBeLessThanOrEqual(size.viewport.height)
    const controls = lastRow.locator('button:visible, input:visible')
    const count = await controls.count()
    expect(count).toBeGreaterThan(0)
    const micNow = await box(mic)
    for (let i = 0; i < count; i++) {
      const c = await box(controls.nth(i))
      expect(overlaps(c, micNow), `the button covers "${await controls.nth(i).getAttribute('aria-label')}"`).toBe(false)
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mic-${size.viewport.width}x${size.viewport.height}.png` })

    // The undo toast: the button moves above it, never over it.
    const row = page.locator('div.group').filter({ hasText: 'Buy groceries' }).last()
    await row.getByRole('button', { name: 'Task options' }).click()
    await page.getByRole('menuitem', { name: /^Delete/i }).click()
    const undoButton = page.getByRole('button', { name: 'Undo' })
    await expect(undoButton).toBeVisible()
    const card = page.locator('.toast-dock > *').filter({ has: undoButton })
    await expect
      .poll(async () => overlaps(await box(card), await box(mic)), { message: 'the button covers the undo toast', timeout: 3000 })
      .toBe(false)
    await expect(mic).toBeVisible()
    const micLifted = await box(mic)
    expect(micLifted.y).toBeGreaterThanOrEqual(0)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mic-${size.viewport.width}x${size.viewport.height}-undo.png` })
    await context.close()
  })
}
