// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { history, undo as cmUndo } from '@codemirror/commands'
import { renderHook, act } from '@testing-library/react'
import type * as ReactRouter from '@tanstack/react-router'
import { useStore } from '@/store'
import { setupStore, seedStore, installFakePersistence, makeOcc, makeRoots, testKey, TEST_VAULT } from '@/test-utils'
import { toast } from 'sonner'
import { useEntryEditor } from './useEntryEditor'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn(), warning: vi.fn() }) }))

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

afterEach(() => { vi.useRealTimers() })

/** A real CodeMirror with history, wired the way EntryEditor wires it. */
function mountBody(hooks: ReturnType<typeof open>['result']['current']) {
  const view: EditorView = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: '',
      extensions: [history(), EditorView.updateListener.of(u => {
        if (!u.docChanged) return
        hooks.typedBody(view)
        hooks.scheduleAutoSave(u.state.doc.toString())
      })],
    }),
  })
  const type = (text: string) => act(() => { view.dispatch({ changes: { from: view.state.doc.length, insert: text } }) })
  return { view, type }
}

describe('editor Undo', () => {
  describe('toast', () => {
    const undoSays = (result: ReturnType<typeof open>['result'], text: string) => {
      act(() => { result.current.handleUndo!() })
      expect(toast).toHaveBeenLastCalledWith(text, { id: 'editor-undo' })
    }

    it('names a removed item as restored', () => {
      const { result } = open()
      act(() => { result.current.saveMeta({ ...result.current.entry, items: ['[ ] eggs'] }) })
      undoSays(result, 'Restored milk')
    })

    it('names a ticked item', () => {
      const { result } = open()
      act(() => { result.current.saveMeta({ ...result.current.entry, items: ['[x] milk', '[ ] eggs'] }) })
      undoSays(result, 'Unticked milk')
    })

    it('names a field change', () => {
      const { result } = open()
      act(() => { result.current.saveMeta({ ...result.current.entry, priority: 'high' }) })
      undoSays(result, 'Priority restored')
    })
  })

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

  it('takes back description typing, then the list change before it', () => {
    vi.useFakeTimers()
    const { result } = open()
    const { view, type } = mountBody(result.current)

    act(() => { result.current.saveMeta({ ...result.current.entry, items: ['[ ] eggs'] }) })
    type('hel')
    act(() => { vi.advanceTimersByTime(100) })
    type('lo')
    // A burst is one step, so one tap takes back all of it.
    act(() => { result.current.handleUndo!() })
    expect(view.state.doc.toString()).toBe('')
    expect(entry().root.items).toEqual(['[ ] eggs'])

    act(() => { result.current.handleUndo!() })
    expect(entry().root.items).toEqual(['[ ] milk', '[ ] eggs'])
    expect(result.current.handleUndo).toBeUndefined()
    view.destroy()
  })

  it('keeps typing and a list change within 1.5 s as two steps in order', () => {
    vi.useFakeTimers()
    const { result } = open()
    const { view, type } = mountBody(result.current)

    type('hello')
    act(() => { result.current.saveMeta({ ...result.current.entry, items: ['[ ] eggs'] }) })
    act(() => { result.current.handleUndo!() })
    expect(entry().root.items).toEqual(['[ ] milk', '[ ] eggs'])
    expect(view.state.doc.toString()).toBe('hello')
    act(() => { result.current.handleUndo!() })
    expect(view.state.doc.toString()).toBe('')
    view.destroy()
  })

  it('skips description steps that Ctrl+Z already took back', () => {
    vi.useFakeTimers()
    const { result } = open()
    const { view, type } = mountBody(result.current)

    act(() => { result.current.saveMeta({ ...result.current.entry, items: ['[ ] eggs'] }) })
    type('a')
    act(() => { cmUndo(view) })
    act(() => { result.current.handleUndo!() })
    expect(entry().root.items).toEqual(['[ ] milk', '[ ] eggs'])
    view.destroy()
  })

  it('drops description steps once the editor was remounted', () => {
    vi.useFakeTimers()
    const { result } = open()
    const { view, type } = mountBody(result.current)

    act(() => { result.current.saveMeta({ ...result.current.entry, items: ['[ ] eggs'] }) })
    type('a')
    view.destroy()
    act(() => { result.current.handleUndo!() })
    expect(entry().root.items).toEqual(['[ ] milk', '[ ] eggs'])
  })

  it('takes back title typing, then the list change before it', () => {
    vi.useFakeTimers()
    const { result } = open()
    const type = (title: string) => act(() => {
      result.current.typedTitle(result.current.entry.title)
      result.current.setEntry(prev => ({ ...prev, title }))
      result.current.scheduleAutoSave('')
    })
    const before = result.current.entry.title

    act(() => { result.current.saveMeta({ ...result.current.entry, items: ['[ ] eggs'] }) })
    type('Ren')
    act(() => { vi.advanceTimersByTime(100) })
    type('Renamed')
    act(() => { result.current.handleUndo!() })
    expect(result.current.entry.title).toBe(before)
    expect(result.current.entry.items).toEqual(['[ ] eggs'])

    act(() => { result.current.handleUndo!() })
    expect(entry().root.items).toEqual(['[ ] milk', '[ ] eggs'])
    expect(result.current.handleUndo).toBeUndefined()
  })
})
