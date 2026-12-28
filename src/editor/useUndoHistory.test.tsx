// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type * as ReactRouter from '@tanstack/react-router'
import { useStore } from '@/store'
import { setupStore, seedStore, installFakePersistence, makeOcc, makeRoots, testKey, TEST_VAULT } from '@/test-utils'
import { useEntryEditor } from './useEntryEditor'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const [actual, { navigateStub }] = await Promise.all([importOriginal<typeof ReactRouter>(), import('@/test-utils/router')])
  return { ...actual, ...navigateStub({ navigate: vi.fn(), back: vi.fn() }) }
})

setupStore()
installFakePersistence()

const KEY = testKey('note.md')
const entry = () => useStore.getState().entries.get(KEY)!

function open() {
  const occ = makeOcc({ id: 'occ-1', entryKey: KEY, date: '2026-06-01', metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md' } })
  seedStore([{ ...occ, metadata: { participants: [] } }], makeRoots('note.md', { items: ['[ ] milk', '[ ] eggs'] }))
  return renderHook(() => useEntryEditor(occ))
}

describe('editor Undo', () => {
  it('takes back list and field changes one at a time, newest first', () => {
    const { result } = open()
    expect(result.current.handleUndo).toBeUndefined()

    act(() => { result.current.saveMeta({ ...result.current.entry, items: ['[ ] eggs'] }) })
    act(() => { result.current.saveMeta({ ...result.current.entry, priority: 'high' }) })

    act(() => { result.current.handleUndo!() })
    expect(result.current.entry).toMatchObject({ priority: null, items: ['[ ] eggs'] })
    act(() => { result.current.handleUndo!() })
    expect(entry().root.items).toEqual(['[ ] milk', '[ ] eggs'])
    expect(result.current.entry.items).toEqual(['[ ] milk', '[ ] eggs'])
    expect(result.current.handleUndo).toBeUndefined()
  })

  it('leaves a title typed since, and the description, alone', () => {
    const { result } = open()

    act(() => { result.current.saveMeta({ ...result.current.entry, items: [] }) })
    act(() => {
      result.current.setEntry(prev => ({ ...prev, title: 'Renamed' }))
      result.current.scheduleAutoSave('typed since')
    })
    act(() => { result.current.handleUndo!() })

    expect(entry().root).toMatchObject({ title: 'Renamed', body: 'typed since', items: ['[ ] milk', '[ ] eggs'] })
  })
})
