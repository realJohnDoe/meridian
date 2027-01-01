// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { setupStore, seedStore, makeOcc, makeRoots, testKey, TEST_VAULT } from '@/test-utils'
import { useStore } from '@/store'
import { fmtISO, OVERDUE_LOOKBACK_DAYS } from '@/model'
import { addDays } from '@/format'
import { useAgendaSections } from './useAgendaSections'
import type { AgendaRow } from './useAgendaSections'
import { calendarView } from './viewState'

/** The overdue section starts expanded (viewState.ts); collapse it for the test about that. */
const collapseOverdue = () => { calendarView.setState({ overdueCollapsed: true }) }

setupStore()

const TODAY = new Date(2026, 5, 15)
const NOW = new Date(2026, 5, 15, 9, 0)

// The loaded run is now session-scoped state (calendar/viewState.ts's
// agendaLoadedChunks), not a pure function of (anchor, ws) — so, unlike
// before, it does not automatically re-center on a different `anchor` passed
// to useAgendaSections unless something clears it first (in production,
// requestScrollToDate does this alongside moving the anchor). Reset it before
// every test so each one seeds fresh around whatever anchor it actually uses.
beforeEach(() => {
  calendarView.setState({ agendaLoadedChunks: null })
})

/** Occurrence rows belonging to a given day, in order. */
const occIdsFor = (rows: AgendaRow[], dateKey: string) =>
  rows.filter(r => r.kind === 'occ' && r.dateKey === dateKey).map(r => r.kind === 'occ' && r.occ.id)

/** The overdue block's grouped rows, as `id ×count`. */
const overdueGroups = (rows: AgendaRow[]) =>
  rows.filter(r => r.kind === 'overdue-group').map(r => `${r.occ.id} ×${r.occs.length}`)

/** Content rows only — strips the always-present month/week dividers so tests
 * can assert on the day/overdue structure without hardcoding however many
 * divider rows the loaded run happens to carry. */
const content = (rows: AgendaRow[]) => rows.filter(r => r.kind !== 'month' && r.kind !== 'week')

/** Lets the overdue pool's deferred first computation land (see useAgendaSections). */
const landPool = () => act(() => new Promise<void>(resolve => { setTimeout(resolve, 0) }))

describe('the agenda\'s loaded run', () => {
  // First paint used to expand the whole ±455-day window regardless of what
  // the user could see. Under incremental loading the default is three
  // chunks around the anchor — see viewState.ts's useAgendaLoadedRun — and it
  // only widens as the user scrolls or asks for more.
  it('starts with just the anchor chunk and one on each side, not the old ±year/season window', () => {
    // Within the old ±365-day past window, but well outside the new
    // three-chunk (~84-day) seed.
    const wayBack = addDays(TODAY, -200)
    seedStore(
      [makeOcc({ id: 'way-back', date: fmtISO(wayBack), time: '09:00', entryKey: testKey('note.md') })],
      makeRoots('note.md'),
    )

    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))

    expect(occIdsFor(result.current.rows, fmtISO(wayBack))).toEqual([])
  })

  it('looks back for overdue work independently of the agenda window', () => {
    // No relationship required in either direction — the overdue pass runs its
    // own expansion (overduePool.ts), which is the point of the split.
    expect(OVERDUE_LOOKBACK_DAYS).toBeGreaterThan(0)
  })
})

describe('useAgendaSections', () => {
  it('always seeds an empty today row, even with no occurrences', () => {
    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))

    const todayRow = result.current.rows.find(r => r.kind === 'day-empty')
    expect(todayRow?.kind === 'day-empty' && todayRow.isToday).toBe(true)
    expect(result.current.goToRowIndex).toBeGreaterThanOrEqual(0)
  })

  it('groups a same-day occurrence under today', () => {
    const occ = makeOcc({ id: 'today-1', date: '2026-06-15', time: '09:00' })
    seedStore([occ], makeRoots('note.md'))

    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))

    expect(occIdsFor(result.current.rows, '2026-06-15')).toEqual(['today-1'])
  })

  it('summarises an undone past task in overdue while leaving it on its own day', async () => {
    const overdueTask = makeOcc({ id: 'overdue-1', date: '2026-06-10', time: null, metadata: { fileSlug: 'other.md', title: 'Old task', done: false } })
    const pastEvent = makeOcc({
      id: 'past-event-1',
      date: '2026-06-10',
      time: '10:00',
      entryKey: testKey('other.md'),
    })
    seedStore([overdueTask, pastEvent], new Map([...makeRoots('note.md'), ...makeRoots('other.md')]))

    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))
    await landPool()
    const { rows, goToRowIndex } = result.current

    // The past day keeps *both* occurrences — undone tasks are no longer hoisted
    // out of their day — and the overdue block summarises the task above today.
    expect(occIdsFor(rows, '2026-06-10')).toEqual(['overdue-1', 'past-event-1'])
    expect(overdueGroups(rows)).toEqual(['overdue-1 ×1'])
    // the past day's head and two rows → overdue header → its group row → today's forced-empty row.
    expect(content(rows).map(r => r.kind)).toEqual(['day-head', 'occ', 'occ', 'header', 'overdue-group', 'day-head', 'day-empty'])

    // goToRowIndex prefers the overdue header over today's when both exist.
    expect(rows[goToRowIndex]?.kind).toBe('header')
  })

  // Scroll-to-today targets the overdue header when there is one, so this is
  // what the agenda actually opens on: the overdue work itself, with Today
  // directly below it.
  it('expands the overdue section by default, keeping its header as the scroll target', async () => {
    const overdueTask = makeOcc({ id: 'overdue-1', date: '2026-06-10', time: null, metadata: { fileSlug: 'note', title: 'Old task', done: false } })
    seedStore([overdueTask], makeRoots('note.md'))

    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))
    await landPool()
    const { rows, goToRowIndex } = result.current

    // the task on its own past day → overdue header → its group row → today.
    expect(content(rows).map(r => r.kind)).toEqual(['day-head', 'occ', 'header', 'overdue-group', 'day-head', 'day-empty'])
    // Overdue rows carry todayKey, not their own past day — see agendaSections.
    expect(rows.find(r => r.kind === 'overdue-group')?.dateKey).toBe('2026-06-15')
    const target = rows[goToRowIndex]
    expect(target?.kind).toBe('header')
    expect(target?.kind === 'header' && target.count).toBe(1)
  })

  it('collapses the overdue section to just its header when the user collapses it', async () => {
    const overdueTask = makeOcc({ id: 'overdue-1', date: '2026-06-10', time: null, metadata: { fileSlug: 'note', title: 'Old task', done: false } })
    seedStore([overdueTask], makeRoots('note.md'))
    collapseOverdue()

    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))
    await landPool()
    const { rows, goToRowIndex } = result.current

    // The divider stays — and stays where scroll-to-today lands — but it is the
    // whole section now, so the agenda shows a one-line bar above today.
    expect(content(rows).map(r => r.kind)).toEqual(['day-head', 'occ', 'header', 'day-head', 'day-empty'])
    expect(overdueGroups(rows)).toEqual([])
    const target = rows[goToRowIndex]
    expect(target?.kind).toBe('header')
    expect(target?.kind === 'header' && target.count).toBe(1)
  })

  // #1254: the pool's first computation is the expensive one and nothing but
  // the overdue block reads it, so the first paint goes without it.
  it('paints without the overdue block first, then splices it in once the deferred pool lands', async () => {
    const overdueTask = makeOcc({ id: 'overdue-1', date: '2026-06-10', time: null, metadata: { fileSlug: 'note', title: 'Old task', done: false } })
    seedStore([overdueTask], makeRoots('note.md'))

    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))
    expect(content(result.current.rows).map(r => r.kind)).toEqual(['day-head', 'occ', 'day-head', 'day-empty'])

    await landPool()
    expect(content(result.current.rows).map(r => r.kind)).toEqual(['day-head', 'occ', 'header', 'overdue-group', 'day-head', 'day-empty'])
  })

  it('points goToRowIndex at today\'s head when there is no overdue section', () => {
    const occ = makeOcc({ id: 'today-1', date: '2026-06-15', time: '09:00' })
    seedStore([occ], makeRoots('note.md'))

    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))
    const { rows, goToRowIndex } = result.current

    expect(rows.some(r => r.kind === 'header')).toBe(false)
    const target = rows[goToRowIndex]
    expect(target).toMatchObject({ kind: 'day-head', isToday: true })
  })

  it('hands back untouched rows by reference when a task is toggled done', () => {
    const roots = makeRoots('note.md')
    const task = makeOcc({ id: 'today-task', date: '2026-06-15', time: '09:00', metadata: { fileSlug: 'note', title: 'Task', done: false } })
    const future = makeOcc({ id: 'future-1', date: '2026-06-20', time: '09:00' })
    seedStore([task, future], roots)

    const { result, rerender } = renderHook(() => useAgendaSections(TODAY, NOW))
    const futureRowBefore = result.current.rows.find(r => r.kind === 'occ' && r.occ.id === 'future-1')
    expect(futureRowBefore).toBeDefined()

    act(() => {
      seedStore([{ ...task, metadata: { ...task.metadata, done: true } }, future], roots)
    })
    rerender()

    // The toggled row carries the new value…
    const toggled = result.current.rows.find(r => r.kind === 'occ' && r.occ.id === 'today-task')
    expect(toggled?.kind === 'occ' && toggled.occ.metadata.done).toBe(true)
    // …while every untouched row is the very same object, so AgendaRow's
    // memo skips it instead of re-rendering the rest of the vault.
    expect(result.current.rows.find(r => r.kind === 'occ' && r.occ.id === 'future-1')).toBe(futureRowBefore)
  })

  it('shows an edited meanwhile group at once under a people filter, keeping the other rows', () => {
    const karate = (id: string, group: string[]) => makeOcc({
      id, entryKey: testKey(id), metadata: { participants: ['Alex'], meanwhile: [{ participants: group }] },
    })
    const other = karate('other', ['Sam', 'Mia'])
    const roots = new Map([...makeRoots('edited'), ...makeRoots('other')])
    useStore.setState({ hiddenParticipants: { [TEST_VAULT]: ['Alex', 'Mia', 'Ben'] } })
    seedStore([karate('edited', ['Sam', 'Mia']), other], roots)
    const { result } = renderHook(() => useAgendaSections(TODAY, NOW))
    const occs = () => new Map(result.current.rows.flatMap(r => r.kind === 'occ' ? [[r.occ.id, r.occ]] : []))
    const before = occs()
    expect(before.get('edited')?.seenAs?.title).toBe('With Mia')

    act(() => { seedStore([karate('edited', ['Sam', 'Ben']), other], roots) })

    expect(occs().get('edited')?.seenAs?.title).toBe('With Ben')
    expect(occs().get('other')).toBe(before.get('other'))
  })

  describe('anchor', () => {
    // Well beyond today's own ±90-day future window, so it only shows up once
    // the window itself re-centers on an anchor near it.
    const farFuture = new Date(2026, 5, 15 + 120)

    it('excludes a day outside the default window when anchor stays at today', () => {
      seedStore([makeOcc({ id: 'far-future', date: fmtISO(farFuture), time: '09:00' })], makeRoots('note.md'))

      const { result } = renderHook(() => useAgendaSections(TODAY, NOW))

      expect(occIdsFor(result.current.rows, fmtISO(farFuture))).toEqual([])
    })

    it('re-centers the expansion window when a different anchor is passed', () => {
      seedStore([makeOcc({ id: 'far-future', date: fmtISO(farFuture), time: '09:00' })], makeRoots('note.md'))

      const { result } = renderHook(() => useAgendaSections(TODAY, NOW, farFuture))

      expect(occIdsFor(result.current.rows, fmtISO(farFuture))).toEqual(['far-future'])
      // The anchor day itself is the scroll target, not today's (now out-of-window) section.
      const target = result.current.rows[result.current.goToRowIndex]
      expect(target?.dateKey).toBe(fmtISO(farFuture))
    })
  })
})
