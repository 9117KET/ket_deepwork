/**
 * domain/popoverPlacement.ts
 *
 * Where an anchored popover goes, inside the part of the page that can be
 * seen. On a phone that is the *visual* viewport: when the on-screen keyboard
 * is up it covers the bottom of the layout viewport, and a popover placed
 * against `window.innerHeight` lands underneath it. All figures are in the
 * coordinates `getBoundingClientRect` and `position: fixed` use (the layout
 * viewport); `view` is the visible rectangle in those same coordinates, i.e.
 * `visualViewport.offsetTop/offsetLeft/width/height`.
 *
 * Under the anchor first, above it when there is no room below; when neither
 * fits (a short screen with the keyboard up) it is pulled fully into view,
 * even if that means covering the anchor, because a popover you cannot see
 * cannot be used.
 */

export interface Rect {
  top: number
  bottom: number
  right: number
}

export interface Size {
  width: number
  height: number
}

export interface View {
  top: number
  left: number
  width: number
  height: number
}

export const POPOVER_GAP_PX = 6
export const POPOVER_EDGE_PX = 8

export function placePopover(anchor: Rect, panel: Size, view: View): { top: number; left: number } {
  const minTop = view.top + POPOVER_EDGE_PX
  const maxTop = view.top + view.height - POPOVER_EDGE_PX - panel.height
  const below = anchor.bottom + POPOVER_GAP_PX
  const above = anchor.top - POPOVER_GAP_PX - panel.height

  const fits = (t: number) => t >= minTop && t <= maxTop
  let top: number
  if (fits(below)) top = below
  else if (fits(above)) top = above
  // Neither: the anchor is half hidden (under the keyboard, say) or the
  // screen is too short. Pull it into view on the side nearest the anchor.
  else top = Math.max(minTop, Math.min(maxTop, above))

  const minLeft = view.left + POPOVER_EDGE_PX
  const maxLeft = view.left + view.width - POPOVER_EDGE_PX - panel.width
  const left = Math.max(minLeft, Math.min(maxLeft, anchor.right - panel.width))
  return { top, left }
}
