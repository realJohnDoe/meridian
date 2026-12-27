import type { VirtualItem } from '@tanstack/react-virtual'
import type { AgendaRow } from './agendaSections'

/** One day's sheet: the box around all of its rows, gaps above and below included. */
export interface DaySheet {
  key: string
  isToday: boolean
  start: number
  size: number
  shrinks: true
}

const isSheetRow = (r: AgendaRow | undefined) => r?.kind === 'day-head' || r?.kind === 'occ' || r?.kind === 'day-empty'

/**
 * The sheets of the days with a mounted row, at their full extent even where a
 * day runs past the mounted rows. One element per day rather than a slice per
 * row: slices tear while rows glide, and show hairlines at fractional offsets.
 */
export function daySheets(rows: AgendaRow[], mounted: VirtualItem[], measurements: VirtualItem[]): DaySheet[] {
  const sheets: DaySheet[] = []
  let last = -1
  for (const { index } of mounted) {
    if (index <= last || !isSheetRow(rows[index])) continue
    let first = index
    while (rows[first]!.kind !== 'day-head') first--
    last = index
    while (isSheetRow(rows[last + 1]) && rows[last + 1]!.kind !== 'day-head') last++
    const head = rows[first] as Extract<AgendaRow, { kind: 'day-head' }>
    const { start } = measurements[first]!
    sheets.push({ key: `s|${head.dateKey}`, isToday: head.isToday, start, size: measurements[last]!.end - start, shrinks: true })
  }
  return sheets
}
