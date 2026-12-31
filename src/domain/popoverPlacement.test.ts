import { describe, expect, it } from 'vitest'
import { placePopover } from './popoverPlacement'

const panel = { width: 256, height: 230 }
const phone = { top: 0, left: 0, width: 390, height: 844 }

describe('placePopover', () => {
  it('sits under the anchor when there is room', () => {
    expect(placePopover({ top: 100, bottom: 148, right: 300 }, panel, phone)).toEqual({ top: 154, left: 44 })
  })

  it('goes above the anchor near the bottom of the screen', () => {
    expect(placePopover({ top: 700, bottom: 748, right: 300 }, panel, phone).top).toBe(700 - 6 - 230)
  })

  it('stays above the keyboard: the visible area, not the whole page, decides', () => {
    // Keyboard up: only the top 450px can be seen. The anchor at 420 has no
    // room below (it would end at 704), so the panel goes above it.
    const withKeyboard = { top: 0, left: 0, width: 390, height: 450 }
    const { top } = placePopover({ top: 420, bottom: 468, right: 300 }, panel, withKeyboard)
    expect(top + panel.height).toBeLessThanOrEqual(450 - 8)
    expect(top).toBeGreaterThanOrEqual(8)
  })

  it('follows a page scrolled under the keyboard (visual viewport offset)', () => {
    // iOS scrolls the visual viewport down inside the layout viewport.
    const view = { top: 300, left: 0, width: 390, height: 400 }
    const { top } = placePopover({ top: 660, bottom: 708, right: 300 }, panel, view)
    expect(top).toBeGreaterThanOrEqual(308)
    expect(top + panel.height).toBeLessThanOrEqual(692)
  })

  it('when neither side fits, is pulled fully into view rather than cut off', () => {
    const tiny = { top: 0, left: 0, width: 390, height: 260 }
    const { top } = placePopover({ top: 100, bottom: 148, right: 300 }, panel, tiny)
    expect(top).toBeGreaterThanOrEqual(8)
    expect(top + panel.height).toBeLessThanOrEqual(260 - 8 + 0.0001)
  })

  it('when the anchor itself is under the keyboard, the popover still shows above it, in view', () => {
    const withKeyboard = { top: 0, left: 0, width: 390, height: 422 }
    const { top } = placePopover({ top: 631, bottom: 679, right: 300 }, panel, withKeyboard)
    expect(top).toBe(422 - 8 - 230)
  })

  it('when the anchor is scrolled above the visible part, the popover shows at its top', () => {
    const view = { top: 400, left: 0, width: 390, height: 400 }
    expect(placePopover({ top: 300, bottom: 348, right: 300 }, panel, view).top).toBe(408)
  })

  it('keeps inside the left and right edges', () => {
    expect(placePopover({ top: 100, bottom: 148, right: 120 }, panel, phone).left).toBe(8)
    expect(placePopover({ top: 100, bottom: 148, right: 600 }, panel, phone).left).toBe(390 - 8 - 256)
  })
})
