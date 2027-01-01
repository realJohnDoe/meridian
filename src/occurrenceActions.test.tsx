// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import {
  beginSwipeDelete, toggleOccDone, completeOverdueOccs, skipOverdueOccs, reopenOcc, moveEntryToVault,
  deleteOccurrenceWithUndo, deleteFutureWithUndo, deleteSeriesWithUndo, deleteWholeFileWithUndo, flushPendingDelete, onNavigationResolved,
} from './occurrenceActions'
import { entryKey as makeEntryKey } from '@/fileIO'
import { Toaster } from '@/components/primitives/toaster'
import { useStore } from '@/store'
import { setupStore, seedStore, installFakePersistence, makeOcc, makeSeries, makeRoots, testKey, makeRootMeta, TEST_VAULT } from '@/test-utils'
import type { Roots, StoreItem, StoreOcc } from '@/types'
import { DEVICE_REF } from '@/vaultRef'

setupStore()
const persistence = installFakePersistence()

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  // Safety net: settle any toast a failed assertion left pending, so its
  // deferred commit can't fire during the *next* test (occurrenceActions'
  // _pendingCommit/_toastId are module-level singletons shared across tests).
  act(() => { vi.advanceTimersByTime(11_000) })
  vi.useRealTimers()
})

function items(): StoreItem[] {
  return useStore.getState().items
}

function findOverrideFor(ownerId: string) {
  return items().find(i => 'ownerId' in i && i.ownerId === ownerId) as { excluded?: boolean } | undefined
}

// sonner mounts a toast's DOM (and its action button) on the animation frame
// after it's added to the store, not synchronously — advance fake timers past
// that frame before querying for toast content.
function flushToastMount() {
  act(() => { vi.advanceTimersByTime(20) })
}

describe('beginSwipeDelete', () => {
  it('optimistically removes a standalone occurrence and defers persistence to auto-close', () => {
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md') })
    seedStore([occ], makeRoots('note.md'))
    render(<Toaster />)

    const apply = beginSwipeDelete(occ)
    act(() => apply())
    flushToastMount()

    expect(items().find(i => i.id === 'occ-1')).toBeUndefined()
    expect(persistence.deletes).toEqual([])
    expect(screen.getByText('Deleted: Standup')).toBeInTheDocument()

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.deletes).toEqual([testKey('note.md')])
  })

  it('removes only the swiped standalone occurrence when the entry has others, keeping the file', () => {
    const a = makeOcc({ id: 'occ-a', entryKey: testKey('note.md') })
    const b = makeOcc({ id: 'occ-b', entryKey: testKey('note.md') })
    seedStore([a, b], makeRoots('note.md'))
    render(<Toaster />)

    act(() => beginSwipeDelete(a)())
    flushToastMount()
    act(() => { vi.advanceTimersByTime(10_100) })

    expect(items().find(i => i.id === 'occ-a')).toBeUndefined()
    expect(items().find(i => i.id === 'occ-b')).toBeDefined()
    expect(persistence.deletes).toEqual([])
    expect(persistence.writes).toEqual([testKey('note.md')])
  })

  it('Undo restores the snapshot, persists the restore, and the deferred commit never persists', () => {
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md') })
    seedStore([occ], makeRoots('note.md'))
    render(<Toaster />)

    const apply = beginSwipeDelete(occ)
    act(() => apply())
    flushToastMount()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(items().find(i => i.id === 'occ-1')).toBeDefined()

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.deletes).toEqual([])
    expect(persistence.writes).toEqual([testKey('note.md')])
  })

  it('excludes (not deletes) a recurring occurrence and writes the file on auto-close', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1' })
    seedStore([series], makeRoots('note.md'))
    render(<Toaster />)

    const apply = beginSwipeDelete(occ)
    act(() => apply())
    flushToastMount()

    expect(findOverrideFor('series-1')?.excluded).toBe(true)
    expect(persistence.writes).toEqual([])

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.writes).toEqual([testKey('note.md')])
    expect(persistence.deletes).toEqual([])
  })

  it('Undo on a recurring occurrence restores the un-excluded snapshot and persists it', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1' })
    seedStore([series], makeRoots('note.md'))
    render(<Toaster />)

    const apply = beginSwipeDelete(occ)
    act(() => apply())
    flushToastMount()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(items()).toEqual([series])

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.writes).toEqual([testKey('note.md')])
    expect(persistence.deletes).toEqual([])
  })

  it('undoing a delete does not revert an unrelated edit made during the toast window', () => {
    const a = makeOcc({ id: 'occ-a', entryKey: testKey('a.md'), date: '2026-06-15', time: null, metadata: { vaultId: TEST_VAULT, fileSlug: 'a.md', title: 'A' } })
    const b = makeOcc({ id: 'occ-b', entryKey: testKey('b.md'), date: '2026-06-16', time: null, metadata: { vaultId: TEST_VAULT, fileSlug: 'b.md', title: 'B', done: false } })
    const roots: Roots = makeRoots('a.md', { title: 'A' })
    roots.set(testKey('b.md'), makeRootMeta('b.md', { title: 'B', tags: [], items: [] }))
    seedStore([a, b], roots)
    render(<Toaster />)

    const apply = beginSwipeDelete(a)
    act(() => apply())
    flushToastMount()

    act(() => { toggleOccDone(b) })
    expect(persistence.writes).toEqual([testKey('b.md')])

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(items().map(i => i.entryKey).sort()).toEqual([testKey('a.md'), testKey('b.md')])
    expect((items().find(i => i.id === 'occ-b') as StoreOcc).metadata.done).toBe(true)
  })

  // ── finding #7: swipe-deleting an entry other files link to ────────────────
  //
  // deleteByFileSlug strips the deleted slug out of every other file's items:
  // list in the STORE, but that cleanup used to never reach the backend (this
  // path never wrote the affected file) and Undo never reversed it (restored
  // only the deleted file's own slug). Both halves are pinned here.

  it('persists the backlink cleanup on commit, not just in the in-memory store', () => {
    const a = makeOcc({ id: 'occ-a', entryKey: testKey('a.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'a.md', title: 'A' } })
    const b = makeOcc({ id: 'occ-b', entryKey: testKey('b.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'b.md', title: 'B' } })
    const roots: Roots = makeRoots('a.md', { title: 'A' })
    roots.set(testKey('b.md'), makeRootMeta('b.md', { title: 'B', tags: [], items: ['[[a.md]]'] }))
    seedStore([a, b], roots)
    render(<Toaster />)

    const apply = beginSwipeDelete(a)
    act(() => apply())
    flushToastMount()

    // Optimistic: the store already reflects the cleanup before the toast settles.
    expect(useStore.getState().roots.get(testKey('b.md'))?.items).toEqual([])
    expect(persistence.writes).toEqual([])

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.deletes).toEqual([testKey('a.md')])
    expect(persistence.writes).toEqual([testKey('b.md')])
  })

  it('Undo restores both the deleted entry and the wikilink other files carried to it', () => {
    const a = makeOcc({ id: 'occ-a', entryKey: testKey('a.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'a.md', title: 'A' } })
    const b = makeOcc({ id: 'occ-b', entryKey: testKey('b.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'b.md', title: 'B' } })
    const roots: Roots = makeRoots('a.md', { title: 'A' })
    roots.set(testKey('b.md'), makeRootMeta('b.md', { title: 'B', tags: [], items: ['[[a.md]]'] }))
    seedStore([a, b], roots)
    render(<Toaster />)

    const apply = beginSwipeDelete(a)
    act(() => apply())
    flushToastMount()
    expect(useStore.getState().roots.get(testKey('b.md'))?.items).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(items().find(i => i.id === 'occ-a')).toBeDefined()
    expect(useStore.getState().roots.get(testKey('b.md'))?.items).toEqual(['[[a.md]]'])

    act(() => { vi.advanceTimersByTime(10_100) })

    // The restore is persisted too — both slugs, since both were reverted.
    expect(persistence.writes.sort()).toEqual([testKey('a.md'), testKey('b.md')])
    expect(persistence.deletes).toEqual([])
  })

  it('a second delete fires the first pending commit immediately, before any timer advances', () => {
    const a = makeOcc({ id: 'occ-a', entryKey: testKey('a.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'a.md', title: 'A' } })
    const b = makeOcc({ id: 'occ-b', entryKey: testKey('b.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'b.md', title: 'B' } })
    const roots: Roots = makeRoots('a.md', { title: 'A' })
    roots.set(testKey('b.md'), makeRootMeta('b.md', { title: 'B', tags: [], items: [] }))
    seedStore([a, b], roots)
    render(<Toaster />)

    const applyA = beginSwipeDelete(a)
    act(() => applyA())
    expect(persistence.deletes).toEqual([])

    let applyB!: () => void
    act(() => { applyB = beginSwipeDelete(b) })
    expect(persistence.deletes).toEqual([testKey('a.md')])

    act(() => applyB())
    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.deletes).toEqual([testKey('a.md'), testKey('b.md')])
  })

  it('deleting the last open occurrence of an after_completion series warns that it ends the series', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'after_completion', interval: '1 day' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1', metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', done: false } })
    seedStore([series], makeRoots('note.md'))
    render(<Toaster />)

    const apply = beginSwipeDelete(occ)
    act(() => apply())
    flushToastMount()

    expect(screen.getByText(/this series only repeats after completion/)).toBeInTheDocument()
  })
})

// ── Editor delete paths (issue #1128) ───────────────────────────────────────
//
// Same deferred-commit/undo contract as beginSwipeDelete, minus the swipe
// animation: the store update lands immediately (no `apply()` step), and
// only the persist/backend write (and Undo) waits on the toast.

describe('delete undo window', () => {
  function swipe(id = 'occ-1') {
    const occ = makeOcc({ id, entryKey: testKey('note.md') })
    seedStore([occ], makeRoots('note.md'))
    render(<Toaster />)
    act(() => beginSwipeDelete(occ)())
    flushToastMount()
    return occ
  }

  it('keeps Undo available past 6 s and undo restores the entry', () => {
    swipe()
    act(() => { vi.advanceTimersByTime(6000) })
    fireEvent.click(screen.getByText('Undo'))
    expect(items().find(i => i.id === 'occ-1')).toBeDefined()
    expect(persistence.deletes).toEqual([])
  })

  it('commits and closes on a navigation after the toast', () => {
    swipe()
    act(() => { vi.advanceTimersByTime(2000) })
    act(() => onNavigationResolved())
    expect(persistence.deletes).toEqual([testKey('note.md')])
  })

  it("survives the delete's own navigation (editor navigateBack), then commits on the next", () => {
    swipe()
    act(() => onNavigationResolved())
    expect(persistence.deletes).toEqual([])
    expect(screen.getByText('Undo')).toBeInTheDocument()
    act(() => onNavigationResolved())
    expect(persistence.deletes).toEqual([testKey('note.md')])
  })

  it('flushPendingDelete persists once and leaves nothing pending', () => {
    swipe()
    act(() => flushPendingDelete())
    expect(persistence.deletes).toEqual([testKey('note.md')])
    act(() => { vi.advanceTimersByTime(11_000) })
    expect(persistence.deletes).toEqual([testKey('note.md')])
  })

  it('does not time out while focus is inside the toast', () => {
    swipe()
    const undo = screen.getByText('Undo')
    act(() => { undo.focus() })
    act(() => { vi.advanceTimersByTime(30_000) })
    expect(persistence.deletes).toEqual([])
    expect(screen.getByText('Undo')).toBeInTheDocument()
  })
})

describe('deleteOccurrenceWithUndo', () => {
  it('excludes a recurring occurrence immediately and defers persistence to auto-close', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1' })
    seedStore([series], makeRoots('note.md'))
    render(<Toaster />)

    deleteOccurrenceWithUndo(occ)
    flushToastMount()

    expect(findOverrideFor('series-1')?.excluded).toBe(true)
    expect(persistence.writes).toEqual([])
    expect(screen.getByText(/^Deleted Standup on /)).toBeInTheDocument()

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.writes).toEqual([testKey('note.md')])
  })

  it('Undo restores the un-excluded snapshot', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1' })
    seedStore([series], makeRoots('note.md'))
    render(<Toaster />)

    deleteOccurrenceWithUndo(occ)
    flushToastMount()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(items()).toEqual([series])

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.writes).toEqual([testKey('note.md')])
    expect(persistence.deletes).toEqual([])
  })
})

describe('deleteFutureWithUndo', () => {
  it('caps the series end immediately and defers persistence to auto-close', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1', date: '2026-06-20' })
    seedStore([series], makeRoots('note.md'))
    render(<Toaster />)

    deleteFutureWithUndo(occ)
    flushToastMount()

    const stored = items().find(i => i.id === 'series-1') as { repeat: { end?: { type: string; date: string } } }
    expect(stored.repeat.end).toEqual({ type: 'until', date: '2026-06-19' })
    expect(persistence.writes).toEqual([])

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.writes).toEqual([testKey('note.md')])
  })

  it('Undo restores the uncapped series', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1', date: '2026-06-20' })
    seedStore([series], makeRoots('note.md'))
    render(<Toaster />)

    deleteFutureWithUndo(occ)
    flushToastMount()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(items()).toEqual([series])
  })
})

describe('deleteSeriesWithUndo', () => {
  it('removes the series and its overrides, leaving a sibling series, and defers persistence to auto-close', () => {
    const series1 = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const series2 = makeSeries({ id: 'series-2', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'weekly' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1' })
    seedStore([series1, series2], makeRoots('note.md'))
    render(<Toaster />)

    deleteSeriesWithUndo(occ)
    flushToastMount()

    expect(items().map(i => i.id)).toEqual(['series-2'])
    expect(persistence.writes).toEqual([])

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.writes).toEqual([testKey('note.md')])
    expect(persistence.deletes).toEqual([])
  })

  it('Undo restores the deleted series alongside its untouched sibling', () => {
    const series1 = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const series2 = makeSeries({ id: 'series-2', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'weekly' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), ownerId: 'series-1' })
    seedStore([series1, series2], makeRoots('note.md'))
    render(<Toaster />)

    deleteSeriesWithUndo(occ)
    flushToastMount()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(items().map(i => i.id).sort()).toEqual(['series-1', 'series-2'])
  })
})

describe('deleteWholeFileWithUndo', () => {
  it('deletes the entry and cleans up backlinks immediately, deferring the write', () => {
    const a = makeOcc({ id: 'occ-a', entryKey: testKey('a.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'a.md', title: 'A' } })
    const b = makeOcc({ id: 'occ-b', entryKey: testKey('b.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'b.md', title: 'B' } })
    const roots: Roots = makeRoots('a.md', { title: 'A' })
    roots.set(testKey('b.md'), makeRootMeta('b.md', { title: 'B', tags: [], items: ['[[a.md]]'] }))
    seedStore([a, b], roots)
    render(<Toaster />)

    deleteWholeFileWithUndo(testKey('a.md'), 'A')
    flushToastMount()

    expect(items().find(i => i.id === 'occ-a')).toBeUndefined()
    expect(useStore.getState().roots.get(testKey('b.md'))?.items).toEqual([])
    expect(persistence.deletes).toEqual([])
    expect(screen.getByText('Deleted: A')).toBeInTheDocument()

    act(() => { vi.advanceTimersByTime(10_100) })

    expect(persistence.deletes).toEqual([testKey('a.md')])
    expect(persistence.writes).toEqual([testKey('b.md')])
  })

  it('Undo restores both the deleted entry and the wikilink other files carried to it', () => {
    const a = makeOcc({ id: 'occ-a', entryKey: testKey('a.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'a.md', title: 'A' } })
    const b = makeOcc({ id: 'occ-b', entryKey: testKey('b.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'b.md', title: 'B' } })
    const roots: Roots = makeRoots('a.md', { title: 'A' })
    roots.set(testKey('b.md'), makeRootMeta('b.md', { title: 'B', tags: [], items: ['[[a.md]]'] }))
    seedStore([a, b], roots)
    render(<Toaster />)

    deleteWholeFileWithUndo(testKey('a.md'), 'A')
    flushToastMount()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(items().find(i => i.id === 'occ-a')).toBeDefined()
    expect(useStore.getState().roots.get(testKey('b.md'))?.items).toEqual(['[[a.md]]'])
  })
})

describe('toggleOccDone', () => {
  it('flips done to true and persists the file', () => {
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', done: false } })
    seedStore([occ], makeRoots('note.md'))

    toggleOccDone(occ)

    expect((items().find(i => i.id === 'occ-1') as StoreOcc).metadata.done).toBe(true)
    expect(persistence.writes).toEqual([testKey('note.md')])
  })

  it('flips done back to false', () => {
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', done: true } })
    seedStore([occ], makeRoots('note.md'))

    toggleOccDone(occ)

    expect((items().find(i => i.id === 'occ-1') as StoreOcc).metadata.done).toBe(false)
  })
})

describe('reopenOcc', () => {
  it('reuses an existing undated standalone entry for the same file', () => {
    const dated = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), date: '2026-06-15', metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', done: true } })
    const undated = makeOcc({ id: 'occ-2', entryKey: testKey('note.md'), date: '', time: null, metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', done: true } })
    seedStore([dated, undated], makeRoots('note.md'))

    reopenOcc(dated)

    expect(items()).toHaveLength(2)
    expect((items().find(i => i.id === 'occ-2') as StoreOcc).metadata.done).toBe(false)
    expect(persistence.writes).toEqual([testKey('note.md')])
  })

  it('creates a fresh undated entry when none exists for the file', () => {
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md'), date: '2026-06-15', metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', participants: ['alice'], done: true, priority: 'high' } })
    seedStore([occ], makeRoots('note.md'))

    reopenOcc(occ)

    const created = items().find(i => i.id !== 'occ-1') as StoreOcc
    expect(created).toBeDefined()
    expect(created.date).toBe('')
    expect(created.metadata.done).toBe(false)
    expect(created.metadata.participants).toEqual(['alice'])
    expect(created.metadata.priority).toBe('high')
    expect(persistence.writes).toEqual([testKey('note.md')])
  })

  it('does not reuse an undated entry belonging to a different file', () => {
    const occA = makeOcc({ id: 'occ-1', entryKey: testKey('a.md'), date: '2026-06-15', metadata: { vaultId: TEST_VAULT, fileSlug: 'a.md', title: 'A', done: true } })
    const undatedB = makeOcc({ id: 'occ-2', entryKey: testKey('b.md'), date: '', time: null, metadata: { vaultId: TEST_VAULT, fileSlug: 'b.md', title: 'B', done: true } })
    const roots: Roots = makeRoots('a.md', { title: 'A' })
    roots.set(testKey('b.md'), makeRootMeta('b.md', { title: 'B', tags: [], items: [] }))
    seedStore([occA, undatedB], roots)

    reopenOcc(occA)

    expect(items()).toHaveLength(3)
    expect((items().find(i => i.id === 'occ-2') as StoreOcc).metadata.done).toBe(true)
  })
})

describe('moveEntryToVault', () => {
  const OTHER_VAULT = 'other-vault'
  const otherKey = (slug: string) => makeEntryKey(OTHER_VAULT, slug)

  function seedOne(slug = 'note.md') {
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey(slug) })
    seedStore([occ], makeRoots(slug))
    useStore.setState({ vaults: [
      { id: TEST_VAULT, name: 'Work', kind: 'local' },
      { id: OTHER_VAULT, name: 'Personal', kind: 'local' },
    ] })
    return occ
  }

  it('re-keys the entry into the target vault and reports where it landed', async () => {
    seedOne()

    const landed = await moveEntryToVault(testKey('note.md'), OTHER_VAULT)

    expect(landed).toBe(otherKey('note.md'))
    expect(items().map(i => i.entryKey)).toEqual([otherKey('note.md')])
    expect(useStore.getState().roots.get(otherKey('note.md'))?.vaultId).toBe(OTHER_VAULT)
    expect(useStore.getState().roots.has(testKey('note.md'))).toBe(false)
  })

  it('persists it as one move — never a write plus an unrelated delete', async () => {
    seedOne()

    await moveEntryToVault(testKey('note.md'), OTHER_VAULT)

    expect(persistence.moves).toEqual([[testKey('note.md'), otherKey('note.md'), expect.stringContaining('title: Note')]])
    expect(persistence.writes).toEqual([])
    expect(persistence.deletes).toEqual([])
  })

  it('allocates a free slug when the target vault already has that file', async () => {
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('note.md') })
    const taken = makeOcc({ id: 'occ-2', entryKey: otherKey('note.md') })
    const roots: Roots = makeRoots('note.md')
    roots.set(otherKey('note.md'), { title: 'Theirs', tags: [], items: [], vaultId: OTHER_VAULT, fileSlug: 'note.md' })
    seedStore([occ, taken], roots)
    useStore.setState({ vaults: [
      { id: TEST_VAULT, name: 'Work', kind: 'local' },
      { id: OTHER_VAULT, name: 'Personal', kind: 'local' },
    ] })

    expect(await moveEntryToVault(testKey('note.md'), OTHER_VAULT)).toBe(otherKey('note.md-2'))
    expect(useStore.getState().roots.get(otherKey('note.md'))?.title).toBe('Theirs')
  })

  it('carries a favourite over, keeping its position', async () => {
    seedOne()
    useStore.setState({ favorites: [testKey('a.md'), testKey('note.md'), testKey('b.md')] })

    await moveEntryToVault(testKey('note.md'), OTHER_VAULT)

    expect(useStore.getState().favorites).toEqual([testKey('a.md'), otherKey('note.md'), testKey('b.md')])
  })

  it('leaves favourites alone when the moved entry was not one', async () => {
    seedOne()
    useStore.setState({ favorites: [testKey('a.md')] })

    await moveEntryToVault(testKey('note.md'), OTHER_VAULT)

    expect(useStore.getState().favorites).toEqual([testKey('a.md')])
  })

  it('moves a device entry as a device move, after saving a delete whose toast is still up', async () => {
    seedOne()
    const deleted = makeOcc({ id: 'occ-2', entryKey: makeEntryKey(DEVICE_REF.id, 'old') })
    const kept = makeOcc({ id: 'occ-3', entryKey: makeEntryKey(DEVICE_REF.id, 'kept') })
    const root = (slug: string) => ({ title: slug, tags: [], items: [], vaultId: DEVICE_REF.id, fileSlug: slug })
    seedStore([deleted, kept], new Map([[deleted.entryKey, root('old')], [kept.entryKey, root('kept')]]))
    beginSwipeDelete(deleted)
    expect(persistence.deletes).toEqual([])

    expect(await moveEntryToVault(kept.entryKey, OTHER_VAULT)).toBe(otherKey('kept'))

    expect(persistence.deletes).toEqual([deleted.entryKey])
    expect(persistence.moves).toEqual([])
  })

  it('does nothing when the entry is already in that vault', async () => {
    seedOne()

    expect(await moveEntryToVault(testKey('note.md'), TEST_VAULT)).toBeNull()
    expect(persistence.moves).toEqual([])
  })

  it('refuses a target that is no longer a registered writable vault', async () => {
    seedOne()
    useStore.setState({ vaults: [{ id: TEST_VAULT, name: 'Work', kind: 'local' }] })

    expect(await moveEntryToVault(testKey('note.md'), OTHER_VAULT)).toBeNull()
    expect(persistence.moves).toEqual([])
    expect(useStore.getState().roots.has(testKey('note.md'))).toBe(true)
  })

  it('does nothing when there is no such entry', async () => {
    seedOne()

    expect(await moveEntryToVault(testKey('gone.md'), OTHER_VAULT)).toBeNull()
    expect(persistence.moves).toEqual([])
    expect(items()).toHaveLength(1)
  })
})

describe('completeOverdueOccs', () => {
  const override = (id: string, date: string) =>
    makeOcc({ id, date, entryKey: testKey('note.md'), ownerId: 'series-1', metadata: { done: false } })
  const dones = () => items().flatMap(i => 'ownerId' in i && i.ownerId ? [`${i.id}:${i.metadata.done}`] : [])
  const undo = (n: number) => fireEvent.click(screen.getAllByRole('button', { name: 'Undo' })[n]!)

  it('writes the tick at once, and each of two quick ticks undoes on its own', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const a = override('a', '2026-01-01')
    seedStore([series, a], makeRoots('note.md'))
    render(<Toaster />)

    act(() => completeOverdueOccs([a]))
    // Generated, so this tick creates its override.
    act(() => completeOverdueOccs([override('b', '2026-01-02')]))
    flushToastMount()

    expect(persistence.writes).toHaveLength(2)
    expect(screen.getAllByText('Done: Standup')).toHaveLength(2)

    // Sonner lists the newest first: undo the older tick only.
    undo(1)
    expect(dones()).toEqual(['a:false', 'b:true'])
    act(() => { vi.advanceTimersByTime(1_000) })
    undo(0)
    expect(dones()).toEqual(['a:false'])
  })

  const seedMissed = () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'schedule', freq: 'daily' } })
    const a = override('a', '2026-01-01')
    seedStore([series, a], makeRoots('note.md'))
    render(<Toaster />)
    return [series, a, override('b', '2026-01-02'), override('c', '2026-01-03')] as const
  }

  it('ticks a whole group in one write, with one Undo that restores the entry', () => {
    const [series, a, b, c] = seedMissed()

    act(() => completeOverdueOccs([a, b, c]))
    flushToastMount()

    expect(persistence.writes).toHaveLength(1)
    expect(dones()).toEqual(['a:true', 'b:true', 'c:true'])
    expect(screen.getByText('Done: Standup ×3')).toBeInTheDocument()
    undo(0)
    expect(items()).toEqual([series, a])
  })

  it('skips a whole group under one Undo, writing once the toast closes', () => {
    const [series, a, b, c] = seedMissed()
    const excluded = () => items().filter(i => 'excluded' in i && i.excluded)

    act(() => skipOverdueOccs([a, b, c]))
    flushToastMount()
    expect(excluded()).toHaveLength(3)
    expect(persistence.writes).toEqual([])
    undo(0)
    expect(items()).toEqual([series, a])

    act(() => skipOverdueOccs([a, b, c]))
    persistence.writes.length = 0
    act(() => { vi.advanceTimersByTime(10_100) })
    expect(persistence.writes).toEqual([testKey('note.md')])
  })

  it('skips a lone task spanning several days as a swipe would, taking its file', () => {
    const task = makeOcc({ id: 'trip', entryKey: testKey('note.md'), metadata: { done: false } })
    seedStore([task], makeRoots('note.md'))

    act(() => skipOverdueOccs([task, task]))
    act(() => { flushPendingDelete() })

    expect(items()).toEqual([])
    expect(persistence.deletes).toEqual([testKey('note.md')])
  })

  it('warns when skipping every open occurrence ends an after-completion series', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('note.md'), repeat: { type: 'after_completion', interval: '1d' } })
    const a = override('a', '2026-01-01')
    const b = override('b', '2026-01-02')
    seedStore([series, a, b], makeRoots('note.md'))
    render(<Toaster />)

    act(() => skipOverdueOccs([a, b]))
    flushToastMount()

    expect(screen.getByText(/only repeats after completion/)).toBeInTheDocument()
  })

  it('does nothing for an empty group', () => {
    completeOverdueOccs([])
    skipOverdueOccs([])

    expect(persistence.writes).toEqual([])
  })
})
