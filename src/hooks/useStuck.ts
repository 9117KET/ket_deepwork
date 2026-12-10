/**
 * hooks/useStuck.ts
 *
 * Whether a `position: sticky` element is currently pinned to the top of its
 * scroller. Used to show the day header's hairline only while content is
 * scrolling under it (a scroll edge, not a permanent border).
 *
 * The scroller differs by width: the window on a phone, `<main>` from `md` up
 * (and on a landscape phone). So the observer's root is the nearest scrolling
 * ancestor, found again on resize, and its top margin is the element's own
 * sticky `top` plus one pixel: once the element is pinned, that last pixel is
 * cut off and the ratio drops below 1.
 *
 * Returns a callback ref, because the element mounts after hydration.
 */

import { useCallback, useEffect, useState } from 'react'

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return node
  }
  return null
}

export function useStuck<T extends HTMLElement>(): [(node: T | null) => void, boolean] {
  const [element, setElement] = useState<T | null>(null)
  const [stuck, setStuck] = useState(false)
  const ref = useCallback((node: T | null) => setElement(node), [])

  useEffect(() => {
    if (!element || typeof IntersectionObserver === 'undefined') return
    let observer: IntersectionObserver | null = null

    const observe = () => {
      observer?.disconnect()
      const top = parseFloat(getComputedStyle(element).top) || 0
      observer = new IntersectionObserver(
        ([entry]) => {
          const rootTop = entry.rootBounds?.top
          setStuck(rootTop != null && entry.intersectionRatio < 1 && entry.boundingClientRect.top < rootTop)
        },
        { root: scrollParent(element), rootMargin: `${-(top + 1)}px 0px 0px 0px`, threshold: [1] },
      )
      observer.observe(element)
    }

    observe()
    window.addEventListener('resize', observe)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', observe)
    }
  }, [element])

  return [ref, stuck]
}
