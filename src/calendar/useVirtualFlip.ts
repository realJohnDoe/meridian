import { useLayoutEffect, useRef } from 'react'

// Same clock as FlipList, so a row that glides here is indistinguishable from
// one gliding in a non-virtualized list (OccurrenceList, ItemsList, Sidebar).
const DURATION = 350
const EASING   = 'cubic-bezier(.4,0,.2,1)'

/** Marks the element a row's glide is applied to. See the hook doc below. */
export const FLIP_KEY_ATTR = 'data-flip-key'

/** What glides: a virtualizer's row, or a box drawn around several of them. */
interface FlipItem {
  key: React.Key | bigint
  start: number
  size: number
  /** A smaller height is glided to, so a box still holds the rows gliding up inside it. */
  shrinks?: boolean
}

/**
 * FLIP for a virtualized list: rows glide between positions rather than
 * jumping there when the list's contents change.
 *
 * FlipList can't do this job. It queries one container for every row it owns
 * and caches their measured positions per instance, which assumes a section
 * owns a contiguous, fully-mounted DOM subtree — a virtualizer mounts a
 * sliding window instead. Worse, it animates `transform`, the very property
 * the virtualizer writes to position each item, and its `translateY()` helper
 * would read the virtualizer's offset back as if it were an in-flight glide.
 *
 * So this measures nothing from the DOM: the virtualizer already knows every
 * row's layout position, and comparing `VirtualItem.start` across commits is
 * both cheaper and exact.
 *
 * Two things it needs from the caller, both load-bearing:
 *
 *  1. **The animated element must not be the one the virtualizer positions.**
 *     A WAAPI animation outranks inline style in the cascade, so animating the
 *     positioned element to `translateY(0)` would override its
 *     `translateY(start)` and stack every mounted row at the top of the list.
 *     The caller renders an inner wrapper carrying FLIP_KEY_ATTR; that is what
 *     gets animated, leaving the outer transform untouched. (The agenda's day
 *     sheets are positioned with `translate` instead, which adds to it.)
 *
 *  2. **`rowsKey` must change only when the row *data* changed** — not on
 *     every render. `start` also shifts when a row above is measured to a
 *     height different from its estimate, which happens constantly while
 *     scrolling through not-yet-measured rows. Animating those would make the
 *     whole list shimmer during an ordinary scroll. Gating on the identity of
 *     the rows array means a glide only ever fires for a real change: a task
 *     completed, deleted, or re-sorted.
 *
 * `isScrolling` is a second, weaker guard for the case where the data does
 * change mid-scroll — the glide would fight the scroll, so skip it. It also
 * keeps the scroll term below honest: the virtualizer re-renders when
 * `isScrolling` flips, so the offset recorded on the last non-scrolling commit
 * is the one the user is actually looking at.
 */
export function useVirtualFlip(
  containerRef: React.RefObject<HTMLElement | null>,
  items: FlipItem[],
  rowsKey: unknown,
  isScrolling: boolean,
): void {
  const prevItemsRef = useRef<Map<string, FlipItem>>(new Map())
  const prevScrollTopRef = useRef(0)
  const prevRowsKeyRef = useRef<unknown>(undefined)
  const animsRef = useRef<Animation[]>([])

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const next = new Map(items.map(it => [String(it.key), it]))

    // Read before anything else in this effect: by now the commit's own scroll
    // correction has already landed, because the effect that applies it
    // (useAnchoredAgendaScroll) is declared ahead of this hook and so runs
    // first in the same layout phase.
    const scrollTop = container.scrollTop

    const prev = prevItemsRef.current
    const prevScrollTop = prevScrollTopRef.current
    const firstRun = prevRowsKeyRef.current === undefined
    const rowsChanged = !firstRun && prevRowsKeyRef.current !== rowsKey

    // Recorded unconditionally, including on the renders we don't animate: the
    // next data change has to glide from where the rows actually are now, which
    // includes any pure-measurement shifts that happened in between.
    prevItemsRef.current = next
    prevScrollTopRef.current = scrollTop
    prevRowsKeyRef.current = rowsKey

    // A glide is pure polish, and this runs inside a layout effect where an
    // exception takes the whole agenda down with it. Skip rather than throw
    // where the Web Animations API isn't there (jsdom, notably).
    if (!rowsChanged || isScrolling || typeof Element.prototype.animate !== 'function') return

    // What a row visibly did, not what its layout coordinate did — the two
    // come apart whenever the commit also moved the scroll offset.
    //
    // A lot of content appearing or disappearing above the viewport (a filter
    // change dropping thousands of overdue rows, a chunk prepended by "Load
    // earlier") shifts every surviving row's `start` enormously, and the
    // agenda compensates the scroll offset by the same amount so they stay put
    // on screen. Subtracting that compensation leaves ~0, so those rows
    // correctly don't animate.
    //
    // This used to be capped at one viewport instead, on the theory that a row
    // moving further than a screen could only be that compensated case. It
    // isn't: checking off a task with a priority sends it from the top of a
    // day's active bucket past every open item below it (occSort.ts), which on
    // a busy day is further than a screen — so the one row the user just
    // touched was the one row that jumped, while its neighbours glided.
    const scrolled = scrollTop - prevScrollTop

    const moved: { key: string; delta: number; heights?: [number, number] }[] = []
    for (const [key, item] of next) {
      const before = prev.get(key)
      // No previous position means the row just scrolled (or was added) into
      // the window — there's nowhere to glide from. Matches FlipList, which
      // also leaves newcomers alone.
      if (before === undefined) continue
      const delta = (before.start - item.start) + scrolled
      const heights: [number, number] | undefined = item.shrinks && before.size > item.size ? [before.size, item.size] : undefined
      if (Math.abs(delta) <= 1 && !heights) continue
      moved.push({ key, delta, heights })
    }
    if (!moved.length) return

    // One query for the whole window (~a few dozen elements), rather than a
    // per-key selector — the keys are built from file slugs and dates and
    // would otherwise need escaping.
    const els = new Map<string, HTMLElement>()
    for (const el of container.querySelectorAll<HTMLElement>(`[${FLIP_KEY_ATTR}]`)) {
      const k = el.getAttribute(FLIP_KEY_ATTR)
      if (k !== null) els.set(k, el)
    }

    for (const a of animsRef.current) a.cancel()
    animsRef.current = []
    for (const { key, delta, heights } of moved) {
      const el = els.get(key)
      if (!el) continue
      animsRef.current.push(el.animate(
        [
          { transform: `translateY(${delta}px)`, ...(heights && { height: `${heights[0]}px` }) },
          { transform: 'translateY(0)', ...(heights && { height: `${heights[1]}px` }) },
        ],
        { duration: DURATION, easing: EASING },
      ))
    }
  }, [containerRef, items, rowsKey, isScrolling])

  useLayoutEffect(() => () => {
    for (const a of animsRef.current) a.cancel()
    animsRef.current = []
  }, [])
}
