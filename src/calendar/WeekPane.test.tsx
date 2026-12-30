// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import WeekPane from './WeekPane'
import { setupStore, seedStore, makeRoots, testKey } from '@/test-utils'
import type { StoreOcc } from '@/types'

setupStore()

// Mon 2026-06-08 … Sun 2026-06-14 (setupStore pins firstDayOfWeek to Monday).
const WEEK_START = '2026-06-08'

function multiday(id: string, date: string, duration: string): StoreOcc {
  return { id, date, time: null, source: 'explicit', entryKey: testKey('note.md'), metadata: { participants: [], duration } }
}

function renderWeek(items: StoreOcc[], overrides: Partial<Parameters<typeof WeekPane>[0]> = {}) {
  seedStore(items, makeRoots('note.md'))
  return render(
    <WeekPane
      startKey={WEEK_START}
      dayCount={7}
      onOpen={() => {}}
      onDayClick={() => {}}
      registerScroller={() => {}}
      onVerticalScroll={() => {}}
      getInitialScrollTop={() => 0}
      {...overrides}
    />,
  )
}

/** The all-day bar's chevron, if any — OccurrencePill labels the bar with the occurrence title. */
function chevronOf(title: string): SVGElement | null {
  return screen.getByRole('button', { name: title }).querySelector('svg')
}

// Chevrons on week bars are deliberately NOT hidden below `sm:` the way
// MonthGrid's are — see renderBar in AllDayStrip. The one-column case is the
// regression these guard: it used to fall back to MonthGrid's `hidden sm:block`
// treatment, so a bar clipped to a single column showed no continuation cue on
// mobile at all, even though the day view showed one for the same event.
describe('WeekPane continuation chevrons', () => {
  it('shows a chevron at every width on a bar continuing past the week start', () => {
    // Fri 5th + 5 days -> Fri…Tue, so it covers Mon+Tue of this week.
    renderWeek([multiday('wide', '2026-06-05', '5 days')])
    expect(chevronOf('Note')?.getAttribute('class')).toContain('lucide-chevron-left')
    expect(chevronOf('Note')?.getAttribute('class')).not.toContain('hidden')
  })

  it('shows a chevron at every width on a one-column-wide bar continuing past the week start', () => {
    // Sun 7th + 2 days -> Sun+Mon, so it covers only Monday of this week.
    renderWeek([multiday('narrow', '2026-06-07', '2 days')])
    expect(chevronOf('Note')?.getAttribute('class')).toContain('lucide-chevron-left')
    expect(chevronOf('Note')?.getAttribute('class')).not.toContain('hidden')
  })

  it('shows a chevron at every width on a one-column-wide bar continuing past the week end', () => {
    // Sun 14th + 3 days -> Sun…Tue, so it covers only Sunday of this week.
    renderWeek([multiday('tail', '2026-06-14', '3 days')])
    expect(chevronOf('Note')?.getAttribute('class')).toContain('lucide-chevron-right')
    expect(chevronOf('Note')?.getAttribute('class')).not.toContain('hidden')
  })

  it('leaves a bar contained in the week without chevrons', () => {
    renderWeek([multiday('inside', '2026-06-09', '2 days')])
    expect(chevronOf('Note')).toBeNull()
  })
})

// A phone's page (see useWeekSpan) shows three days and may start on any weekday.
describe('WeekPane with three days', () => {
  it('renders three columns and the first day\'s week number, even when running into the next week', () => {
    renderWeek([], { startKey: '2026-06-13', dayCount: 3 }) // Sat, Sun, Mon
    expect(screen.getAllByRole('button', { name: /^Create event on .* at 12:00/ })).toHaveLength(3)
    expect(screen.getByLabelText('Week 24')).toBeInTheDocument()
  })

  it('clips a bar to the visible days and marks both ends as continuing', () => {
    renderWeek([multiday('wide', '2026-06-08', '5 days')], { startKey: '2026-06-09', dayCount: 3 })
    const bar = screen.getByRole('button', { name: 'Note' })
    expect(bar.style.gridColumn).toBe('1 / span 3')
    expect(bar.querySelectorAll('svg')).toHaveLength(2)
  })
})

// The strip's collapsed height is two rows (AllDaySlot), "+N" label included.
describe('WeekPane all-day rows', () => {
  it('folds the second bar lane when a day under it needs a "+N"', () => {
    renderWeek([
      multiday('first', '2026-06-08', '3 days'),
      multiday('second', '2026-06-08', '3 days'),
      multiday('third', '2026-06-08', '3 days'),
    ])
    expect(screen.getAllByText('+2')).toHaveLength(3)
  })

  it('mounts the overflow entries only once the strip is opened, and keeps them through the close', () => {
    renderWeek([
      multiday('first', '2026-06-08', '3 days'),
      multiday('second', '2026-06-08', '3 days'),
      multiday('third', '2026-06-08', '3 days'),
    ])
    const bars = () => screen.queryAllByRole('button', { name: 'Note' })
    expect(bars()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Show more events' }))
    expect(bars()).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer events' }))
    expect(bars()).toHaveLength(3)
  })
})

// A non-centre carousel pane renders `live={false}` (see WeekPane's own `live`
// prop comment) — it still shows its entries, preloaded for the swipe.
describe('WeekPane live={false}', () => {
  it('fills in the week’s entries after mounting', () => {
    renderWeek([multiday('wide', '2026-06-05', '5 days')], { live: false })
    expect(screen.getByRole('button', { name: 'Note' })).toBeInTheDocument()
  })
})
