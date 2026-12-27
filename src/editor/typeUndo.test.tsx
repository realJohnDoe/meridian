// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { toast } from 'sonner'
import type * as ReactRouter from '@tanstack/react-router'
import { useStore } from '@/store'
import { setupStore, seedStore, installFakePersistence, makeOcc, makeSeries, makeRoots, testKey, TEST_VAULT } from '@/test-utils'
import { fmtISO } from '@/model'
import { useEntryEditor } from './useEntryEditor'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(() => 1), { dismiss: vi.fn(), warning: vi.fn() }) }))
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const [actual, { navigateStub }] = await Promise.all([importOriginal<typeof ReactRouter>(), import('@/test-utils/router')])
  return { ...actual, ...navigateStub({ navigate: vi.fn(), back: vi.fn() }) }
})

setupStore()
installFakePersistence()
beforeEach(() => { vi.mocked(toast).mockClear() })

const KEY = testKey('note.md')
const items = () => useStore.getState().entries.get(KEY)!.items
const meta = { vaultId: TEST_VAULT, fileSlug: 'note.md' }

const task = () => {
  const occ = makeOcc({ id: 'occ-1', entryKey: KEY, date: '2026-06-01', metadata: { ...meta, done: true, priority: 'high' } })
  // A stored item has no file-level metadata; that lives on the root.
  seedStore([{ ...occ, metadata: { participants: [], done: true, priority: 'high' } }], makeRoots('note.md'))
  return occ
}

const pressUndo = () => {
  const [, opts] = vi.mocked(toast).mock.lastCall!
  act(() => { (opts!.action as unknown as { onClick: () => void }).onClick() })
}

describe('type change Undo', () => {
  it('names what a note drops, and Undo saves it back', () => {
    const occ = task()
    const { result } = renderHook(() => useEntryEditor(occ))
    const before = items()

    act(() => { result.current.handleTypeChange('note') })
    expect(vi.mocked(toast).mock.lastCall![0]).toBe('Removed the priority, done state, and date')
    pressUndo()

    expect(items()).toEqual(before)
    expect(result.current.entry).toMatchObject({ tracked: true, done: true, priority: 'high' })
  })

  it('keeps edits made while the toast is up, also after the editor closed', () => {
    const occ = task()
    const { result, unmount } = renderHook(() => useEntryEditor(occ))

    act(() => { result.current.handleTypeChange('event') })
    act(() => { result.current.setEntry(prev => ({ ...prev, title: 'Renamed' })) })
    act(() => { result.current.saveMeta({ ...result.current.entry, duration: '1h' }) })
    unmount()
    pressUndo()

    expect(items()[0]).toMatchObject({ date: '2026-06-01', metadata: { priority: 'high', done: true, duration: '1h' } })
    expect(useStore.getState().entries.get(KEY)!.root.title).toBe('Renamed')
  })

  it.each(['single', 'all', 'future'] as const)('restores a repeating task at scope %s', scope => {
    const series = makeSeries({ id: 's', entryKey: KEY, date: '2026-05-26', time: null, repeat: { type: 'schedule', freq: 'weekly' }, metadata: { participants: [], done: false, priority: 'high' } })
    const occ = makeOcc({ id: 'o', entryKey: KEY, ownerId: 's', date: '2026-06-09', time: null, source: 'generated', metadata: { ...meta, done: false, priority: 'high' } })
    seedStore([series], makeRoots('note.md'))
    const { result } = renderHook(() => useEntryEditor(occ, scope))

    act(() => { result.current.handleTypeChange('note') })
    expect(items()).not.toEqual([series])
    pressUndo()

    expect(items()).toEqual([series])
  })

  it('says nothing when a new entry loses only its default date', () => {
    const { result } = renderHook(() => useEntryEditor(null, 'all'))
    expect(result.current.entry.scheduled?.date).toBe(fmtISO(new Date()))

    act(() => { result.current.handleTypeChange('note') })

    expect(toast).not.toHaveBeenCalled()
  })
})

describe('type change back from Note', () => {
  it('gives a new task its default date back', () => {
    const { result } = renderHook(() => useEntryEditor(null, 'all'))
    act(() => { result.current.handleTypeChange('note') })
    act(() => { result.current.handleTypeChange('task') })
    expect(result.current.entry.scheduled).toEqual({ date: fmtISO(new Date()), time: '' })
    expect(toast).not.toHaveBeenCalled()
  })

  it('gives a dated task its date and time back in the file', () => {
    const occ = makeOcc({ id: 'occ-1', entryKey: KEY, date: '2026-06-02', time: '15:00', metadata: { ...meta, done: false } })
    seedStore([{ ...occ, metadata: { participants: [], done: false } }], makeRoots('note.md'))
    const { result } = renderHook(() => useEntryEditor(occ))
    act(() => { result.current.handleTypeChange('note') })
    act(() => { result.current.handleTypeChange('task') })
    expect(result.current.entry.scheduled).toEqual({ date: '2026-06-02', time: '15:00' })
    expect(items()[0]).toMatchObject({ date: '2026-06-02', time: '15:00' })
  })

  it('keeps an undated task undated', () => {
    const { result } = renderHook(() => useEntryEditor(null, 'all', undefined, { date: null }))
    act(() => { result.current.handleTypeChange('note') })
    act(() => { result.current.handleTypeChange('task') })
    expect(result.current.entry.scheduled).toBeNull()
  })
})
