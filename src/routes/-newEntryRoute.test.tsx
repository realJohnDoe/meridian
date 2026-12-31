// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type * as ReactRouter from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { toast } from 'sonner'
import { useStore, NO_PARTICIPANT } from '@/store'
import { setEntityPersistence } from '@/persistencePort'
import { saveDefaultLists } from '@/newEntry'
import type { EntryKey } from '@/fileIO'
import { setupStore, seedStore, installFakePersistence, makeOcc, makeRoots, makeRootMeta, testKey, TEST_VAULT } from '@/test-utils'

const { navigateMock, searchMock, historyKeyMock, createOnOpenMock } = vi.hoisted(() => ({
  createOnOpenMock: vi.fn<() => boolean>(),
  navigateMock: vi.fn(),
  searchMock: vi.fn<() => { title?: string }>(),
  historyKeyMock: vi.fn<() => string | undefined>(),
}))

// Same shape as auth.callback.test.tsx: createFileRoute is mocked so the page
// component is reachable without standing up a router.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const [actual, { navigateStub }] = await Promise.all([importOriginal<typeof ReactRouter>(), import('@/test-utils/router')])
  return {
    ...actual,
    ...navigateStub({ navigate: navigateMock, back: vi.fn() }),
    // Runs the page's own selector, so the shape it reads (`location.state`)
    // is part of what this pins rather than an assumption.
    useRouterState: ({ select }: { select: (s: { location: { state: { __TSR_key?: string; createOnOpen?: boolean } } }) => unknown }) =>
      select({ location: { state: { __TSR_key: historyKeyMock(), createOnOpen: createOnOpenMock() } } }),
    createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => searchMock() }),
  }
})

vi.mock('sonner', () => ({ toast: vi.fn() }))

setupStore()
installFakePersistence()

const { Route } = await import('./_entry.entry.new')
const NewEntryPage = (Route as unknown as { component: () => React.ReactElement }).component

const DRAFT_ID = 'history-entry-1'

beforeEach(() => {
  navigateMock.mockClear()
  vi.mocked(toast).mockClear()
  searchMock.mockReturnValue({ title: 'Buy milk' })
  historyKeyMock.mockReturnValue(DRAFT_ID)
  createOnOpenMock.mockReturnValue(true)
  useStore.setState({ vaultLoading: false })
  sessionStorage.clear()
})

describe('/entry/new', () => {
  it('creates the file for a draft the store has never seen', async () => {
    render(<NewEntryPage />)

    await waitFor(() => {
      expect([...useStore.getState().roots.keys()]).toEqual([testKey('buy-milk')])
    })
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('only prefills the draft when the title came from a bare URL', async () => {
    createOnOpenMock.mockReturnValue(false)
    render(<NewEntryPage />)

    expect(await screen.findByDisplayValue('Buy milk')).toBeTruthy()
    await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    expect([...useStore.getState().roots.keys()]).toEqual([])
  })

  it.each([
    ['the lists in the URL that are in its vault', { lists: [testKey('trip'), 'other-vault::trip', 'gone', 3] }, ['trip']],
    ['its default lists without any in the URL', {}, ['inbox']],
  ])('puts the entry on %s', async (_, search, expected) => {
    const other = 'other-vault::trip' as EntryKey
    seedStore(
      [testKey('inbox'), testKey('trip'), other].map(entryKey => makeOcc({ entryKey })),
      new Map([...makeRoots('inbox'), ...makeRoots('trip'), [other, makeRootMeta('trip')]]),
    )
    saveDefaultLists(TEST_VAULT, [testKey('inbox')])
    const { validateSearch } = Route as unknown as { validateSearch: (s: object) => { title?: string } }
    searchMock.mockReturnValue(validateSearch({ title: 'Buy milk', ...search }))
    render(<NewEntryPage />)
    await waitFor(() => {
      const linked = [...useStore.getState().entries.values()].filter(e => e.root.items.includes('[[buy-milk]]'))
      expect(linked.map(e => e.root.fileSlug)).toEqual(expected)
    })
    localStorage.clear()
  })

  it('redirects to the file this draft already created instead of creating a second one', async () => {
    // The reported bug: coming back to /entry/new (Back, or a reload) remounted
    // the editor, which no longer recognised the file its first visit had made
    // and created `buy-milk-2` beside it — carrying the title, but none of the
    // edits that had landed on the first.
    const occ = makeOcc({ id: DRAFT_ID, entryKey: testKey('buy-milk'), metadata: { vaultId: TEST_VAULT, fileSlug: 'buy-milk', title: 'Buy milk', priority: 'high' } })
    seedStore([occ], makeRoots('buy-milk', { title: 'Buy milk' }))

    render(<NewEntryPage />)

    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith(expect.objectContaining({
        params: { vault: TEST_VAULT, slug: 'buy-milk' },
        replace: true,
      }))
    })
    expect([...useStore.getState().roots.keys()]).toEqual([testKey('buy-milk')])
    const items = useStore.getState().items.filter(i => i.entryKey === testKey('buy-milk'))
    expect(items).toHaveLength(1)
    // The edits that landed on the first visit are still there — the resumed
    // session redirects to this file rather than writing a blank draft over it.
    expect((items[0]?.metadata as { priority?: string }).priority).toBe('high')
  })

  describe('after a reload, when parsing has derived new item ids', () => {
    const derived = () => makeOcc({ id: 'derived-id', entryKey: testKey('buy-milk'), metadata: { vaultId: TEST_VAULT, fileSlug: 'buy-milk', title: 'Buy milk' } })

    it('redirects to the file the draft created', async () => {
      const first = render(<NewEntryPage />)
      await waitFor(() => { expect([...useStore.getState().roots.keys()]).toEqual([testKey('buy-milk')]) })
      first.unmount()
      navigateMock.mockClear()
      seedStore([derived()], makeRoots('buy-milk', { title: 'Buy milk' }))

      render(<NewEntryPage />)

      await waitFor(() => {
        expect(navigateMock).toHaveBeenCalledWith(expect.objectContaining({ params: { vault: TEST_VAULT, slug: 'buy-milk' }, replace: true }))
      })
    })

    it('shows the empty form when the created file is gone', async () => {
      const first = render(<NewEntryPage />)
      await waitFor(() => { expect([...useStore.getState().roots.keys()]).toEqual([testKey('buy-milk')]) })
      first.unmount()
      navigateMock.mockClear()
      seedStore([], new Map())

      render(<NewEntryPage />)

      expect(await screen.findByPlaceholderText('Title')).toBeTruthy()
      expect(navigateMock).not.toHaveBeenCalled()
    })
  })

  it('waits for the vaults to finish loading before creating anything', () => {
    useStore.setState({ vaultLoading: true })

    render(<NewEntryPage />)

    // Nothing created against a store that hasn't read every file yet: the
    // first save could otherwise take a slug an unparsed file already owns.
    expect([...useStore.getState().roots.keys()]).toEqual([])
  })

  it('focuses the Title of a blank new entry, but not a prefilled one', async () => {
    searchMock.mockReturnValue({})
    const { unmount } = render(<NewEntryPage />)
    const title = await screen.findByPlaceholderText('Title')
    expect(document.activeElement).toBe(title)
    unmount()

    searchMock.mockReturnValue({ title: 'Buy milk' })
    render(<NewEntryPage />)
    expect(document.activeElement).toBe(document.body)
  })
})

describe('leaving a new entry the filter hides', () => {
  const hideUnassigned = () => { useStore.setState({ hiddenParticipants: { [TEST_VAULT]: [NO_PARTICIPANT] } }) }
  const createAndLeave = async () => {
    const { unmount } = render(<NewEntryPage />)
    await waitFor(() => { expect(useStore.getState().roots.size).toBe(1) })
    unmount()
    await Promise.resolve()
  }
  const failWrites = () => {
    setEntityPersistence({ writeEntity: () => Promise.resolve(false), deleteEntity: () => {}, moveEntity: () => {}, moveDeviceEntities: () => Promise.resolve(null), readFile: () => Promise.resolve(null), readArchiveDate: () => Promise.resolve(null) })
  }

  it('says so, and Show clears the filter', async () => {
    hideUnassigned()
    await createAndLeave()
    expect(toast).toHaveBeenCalledExactlyOnceWith('Saved. Hidden by your filter', expect.anything())
    const { action } = vi.mocked(toast).mock.calls[0]![1] as unknown as { action: { onClick: () => void } }
    action.onClick()
    expect(useStore.getState().hiddenParticipants).toEqual({})
  })

  it('says nothing when no filter hides it', async () => {
    await createAndLeave()
    expect(toast).not.toHaveBeenCalled()
  })

  it('does not say Saved in a sandbox vault, which stores nothing', async () => {
    hideUnassigned()
    failWrites()
    useStore.getState().setVaultSync(TEST_VAULT, { readOnly: true })
    await createAndLeave()
    expect(toast).toHaveBeenCalledExactlyOnceWith('Hidden by your filter', expect.anything())
  })

  it('leaves a failed save to its own error message', async () => {
    hideUnassigned()
    failWrites()
    await createAndLeave()
    expect(toast).not.toHaveBeenCalled()
  })
})

describe('/entry/new on an empty draft', () => {
  const deleteButton = () => screen.queryByRole('button', { name: 'Delete' })
  beforeEach(() => { searchMock.mockReturnValue({}) })

  it('offers Delete once there is a title', async () => {
    render(<NewEntryPage />)
    const title = await screen.findByRole('textbox', { name: 'Title' })
    expect(deleteButton()).not.toBeInTheDocument()
    fireEvent.change(title, { target: { value: 'Buy milk' } })
    expect(deleteButton()).toBeInTheDocument()
  })

  it('offers Delete once there is a description', async () => {
    // Its own draft: the one above has already made a file.
    historyKeyMock.mockReturnValue('history-entry-2')
    render(<NewEntryPage />)
    const content = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.cm-content')
      expect(el).not.toBeNull()
      return el!
    })
    expect(deleteButton()).not.toBeInTheDocument()
    act(() => { EditorView.findFromDOM(content)!.dispatch({ changes: { from: 0, insert: 'Two litres' } }) })
    expect(deleteButton()).toBeInTheDocument()
  })
})
