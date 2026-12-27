import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import type { Virtualizer, VirtualItem } from '@tanstack/react-virtual'
import type { Occurrence } from '@/types'
import type { AgendaRow } from './agendaSections'
import { FLIP_KEY_ATTR } from './useVirtualFlip'

/**
 * Keeps keyboard focus in Overdue when a tick takes away, or moves, the row that
 * had it. Call the returned function before committing the tick. Focus goes to
 * the same row if it stays (a pooled series), else the next overdue row, else
 * the Overdue header, or what took its place once Overdue is empty.
 */
export function useOverdueTickFocus(
  scRef: RefObject<HTMLDivElement | null>,
  rows: AgendaRow[],
  virtualizer: Virtualizer<HTMLDivElement, Element>,
  virtualItems: VirtualItem[],
): (occ: Occurrence) => void {
  const rowsRef = useRef(rows)
  const pendingRef = useRef<{ from: AgendaRow[]; keys: string[]; index: number } | null>(null)

  useLayoutEffect(() => {
    rowsRef.current = rows
    const p = pendingRef.current
    if (!p || p.from === rows) return
    let index = p.keys.map(k => rows.findIndex(r => r.key === k)).find(i => i >= 0)
      ?? rows.findIndex((r, i) => i >= p.index - 1 && r.kind === 'occ')
    index = Math.max(index, 0)
    const el = [...scRef.current?.querySelectorAll(`[${FLIP_KEY_ATTR}]`) ?? []]
      .find(e => e.getAttribute(FLIP_KEY_ATTR) === rows[index]?.key)
    // Not mounted yet: scroll there, and try again once it is.
    if (!el) { virtualizer.scrollToIndex(index); return }
    pendingRef.current = null
    const target = el.querySelector<HTMLElement>('[role="checkbox"]') ?? el.querySelector('button')
    target?.focus()
  }, [rows, virtualItems, virtualizer, scRef])

  return useCallback((occ: Occurrence) => {
    const from = rowsRef.current
    const index = from.findIndex(r => r.kind === 'overdue-group' && r.occ === occ)
    const row = from[index]
    const focused = document.activeElement
    if (!row || focused?.getAttribute('role') !== 'checkbox'
      || focused.closest(`[${FLIP_KEY_ATTR}]`)?.getAttribute(FLIP_KEY_ATTR) !== row.key) return
    const next = from[index + 1]
    pendingRef.current = { from, index, keys: [row.key, next?.kind === 'overdue-group' ? next.key : 'h|__overdue__'] }
  }, [])
}
