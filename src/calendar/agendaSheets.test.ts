import { describe, it, expect } from 'vitest'
import type { VirtualItem } from '@tanstack/react-virtual'
import type { AgendaRow } from './agendaSections'
import { daySheets } from './agendaSheets'

const head = (dateKey: string, isToday = false) => ({ kind: 'day-head', dateKey, isToday }) as AgendaRow
const occ = (dateKey: string) => ({ kind: 'occ', dateKey }) as AgendaRow

/** Rows of 10px each. */
const measure = (rows: AgendaRow[]): VirtualItem[] =>
  rows.map((_, index) => ({ index, key: index, start: index * 10, end: index * 10 + 10, size: 10, lane: 0 }))

describe('daySheets', () => {
  it('draws one box per day and none around Overdue or a divider', () => {
    // Overdue rows carry today's dateKey.
    const rows = [
      { kind: 'week', dateKey: 'a' }, head('a'), occ('a'), occ('a'),
      { kind: 'header', dateKey: 'b' }, { kind: 'overdue-group', dateKey: 'b' },
      head('b', true), { kind: 'day-empty', dateKey: 'b' }, head('c'), occ('c'),
    ] as AgendaRow[]
    const all = measure(rows)
    expect(daySheets(rows, all, all).map(s => [s.key, s.start, s.size, s.isToday])).toEqual([
      ['s|a', 10, 30, false], ['s|b', 60, 20, true], ['s|c', 80, 20, false],
    ])
  })

  it('covers the whole day when only its middle is mounted', () => {
    const rows = [head('a'), ...Array.from({ length: 6 }, () => occ('a')), head('b'), occ('b')]
    const all = measure(rows)
    expect(daySheets(rows, all.slice(3, 5), all).map(s => [s.key, s.start, s.size])).toEqual([['s|a', 0, 70]])
  })
})
