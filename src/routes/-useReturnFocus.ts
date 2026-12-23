import { useEffect, useRef, type FocusEvent, type MouseEvent } from 'react'
import { useRouter } from '@tanstack/react-router'

/** How long after coming back the card may still mount (skeleton, lazy chunk, virtualized rows). */
const CARD_WAIT_MS = 1_000

/**
 * Where on screen the last clicked card was. An occurrence can have two cards
 * in one view (its overdue row and its own day, or each day it spans), and
 * views restore their scroll position, so this tells them apart.
 */
let lastCardTop = 0

/**
 * Puts focus back when the `_app` shell mounts after leaving an entry: on the
 * card of the occurrence that was open, or on the view itself if it shows no
 * such card. Spread the result on the element holding the view.
 *
 * The occurrence comes from the entry's own URL, so this also works for one
 * opened from search or reached after a reload.
 */
export function useReturnFocus() {
  const router = useRouter()
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    const view = ref.current
    // Still the previous location: the router resolves the new one after this mount.
    const left = router.state.resolvedLocation
    if (!view || !left?.pathname.startsWith('/entry/')) return
    // Something else already took the focus, such as the reopened search field.
    if (document.activeElement !== document.body) return

    // At once, so focus is never lost while the cards are still mounting.
    let focused: HTMLElement = view
    view.tabIndex = -1
    view.focus({ preventScroll: true })

    const { id } = left.search as { id?: string }
    if (!id) return

    const focusCard = () => {
      // The user has moved on. (`body` is a card that was remounted, not a move.)
      if (document.activeElement !== focused && document.activeElement !== document.body) { stop(); return }
      const distance = (el: Element) => Math.abs(el.getBoundingClientRect().top - lastCardTop)
      // Not the off-screen carousel panes, which are inert.
      const [card] = [...view.querySelectorAll<HTMLElement>(`[data-occ-key="${CSS.escape(id)}"]:not([inert] *)`)]
        .sort((a, b) => distance(a) - distance(b))
      const next = card?.closest('button') ?? card?.querySelector('button')
      if (!next || next === document.activeElement) return
      focused = next
      next.focus({ preventScroll: true })
    }
    const observer = new MutationObserver(focusCard)
    observer.observe(view, { childList: true, subtree: true })
    const timer = setTimeout(stop, CARD_WAIT_MS)
    function stop() {
      observer.disconnect()
      clearTimeout(timer)
    }
    focusCard()
    return stop
  }, [router])

  return {
    ref,
    // Focusable only while it holds the returned focus: left so, clicking blank
    // space in a list would focus the view and take the arrow keys away from
    // the list's scroller.
    onBlur: (e: FocusEvent) => {
      if (e.target === e.currentTarget) e.currentTarget.removeAttribute('tabindex')
    },
    onClickCapture: (e: MouseEvent) => {
      const card = (e.target as Element).closest('[data-occ-key]')
      if (card) lastCardTop = card.getBoundingClientRect().top
    },
  }
}
