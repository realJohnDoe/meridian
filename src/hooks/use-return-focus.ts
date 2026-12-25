import { useRef } from 'react'

interface FocusHandlers {
  onOpenAutoFocus?: (e: Event) => void
  onCloseAutoFocus?: (e: Event) => void
}

/**
 * Props for a modal's content that put focus back on whatever had it when the
 * modal opened. Radix only restores focus to its own `Trigger`, which the app's
 * controlled dialogs don't render. The given handlers run too, and one that
 * calls `preventDefault()` on close, or a caller that focused something else,
 * keeps the focus where it put it.
 */
export function useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus }: FocusHandlers = {}) {
  const openerRef = useRef<HTMLElement | null>(null)
  return {
    // Runs before Radix moves focus into the modal.
    onOpenAutoFocus: (e: Event) => {
      openerRef.current = document.activeElement as HTMLElement | null
      onOpenAutoFocus?.(e)
    },
    onCloseAutoFocus: (e: Event) => {
      onCloseAutoFocus?.(e)
      if (e.defaultPrevented) return
      e.preventDefault()
      // A caller may already have moved focus on closing, e.g. to the search field.
      if (document.activeElement === document.body) openerRef.current?.focus()
    },
  }
}
