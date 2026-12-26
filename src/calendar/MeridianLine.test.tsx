// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { MeridianLine } from './MeridianLine'
import type { AgendaRow } from './agendaSections'

const day = (isToday: boolean): AgendaRow =>
  ({ kind: 'day-empty', key: 'e', dateKey: '', date: new Date(2026, 5, 15), isToday, hidden: [] })
const week: AgendaRow = { kind: 'week', key: 'w', dateKey: '', label: '' }
const today = { from: 1, to: 3 }

/** Each run of dots the row draws, top to bottom: whether it is in today's colour. */
const runs = (row: AgendaRow, index: number) =>
  [...render(<MeridianLine row={row} index={index} today={today} />).container.querySelectorAll('.meridian-dots')]
    .map(el => el.hasAttribute('data-today'))

describe('MeridianLine', () => {
  it('colours from below today’s badge to above the next day’s, dividers included', () => {
    expect(runs(week, 0)).toEqual([false])
    expect(runs(day(true), 1)).toEqual([false, true])
    expect(runs(week, 2)).toEqual([true])
    expect(runs(day(false), 3)).toEqual([true, false])
    expect(runs(week, 4)).toEqual([false])
  })

  it('skips the overdue block, which is out of date order', () => {
    expect(runs({ kind: 'header', key: 'h', dateKey: '', label: '', collapsible: true, collapsed: false, count: 1 }, 0)).toEqual([])
  })
})
