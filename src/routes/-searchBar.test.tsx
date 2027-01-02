// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { cleanup, render, screen, fireEvent, act, within } from '@testing-library/react'
import { addDays } from 'date-fns'
import type * as ReactRouter from '@tanstack/react-router'
import type * as SearchModule from '@/search'
import { CreateOptions, type CreateOptionsProps } from '@/search'
import { SidebarProvider } from '@/components/primitives/sidebar'
import { setMediaQuery, setupStore, seedStore, makeOcc, makeRoots, testKey, installFakePersistence, TEST_VAULT } from '@/test-utils'
import { Toaster } from '@/components/primitives/toaster'
import { useStore } from '@/store'
import { saveDefaultLists, saveDefaultParticipants } from '@/newEntry'
import { setCurrentDate } from '@/calendar'
import { fmtISO, parseDateString } from '@/model'
import { fmtDay } from '@/format'
import { entryRoute, newEntryRoute, type RouteSeed } from '@/entryRoute'
import SearchBar from './-searchBar'

const { navigateMock, searchMock, paramsMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  searchMock: vi.fn<() => { sq?: string }>(),
  paramsMock: vi.fn<() => { date?: string }>(() => ({})),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouter>()
  return { ...actual, useNavigate: () => navigateMock, useSearch: () => searchMock(), useParams: () => paramsMock() }
})

// The results list and its data flow are covered by SearchOverlay.test.tsx and
// SearchResults.test.tsx; -searchBar.tsx's own job is the docked field and
// wiring props through to the (lazily-loaded) overlay, so the overlay is
// stood in for a marker exposing its props via test-only controls.
vi.mock('@/search', async (importOriginal) => ({
  ...await importOriginal<typeof SearchModule>(),
  SearchOverlay: ({ query, createHint, createOptions, addExisting, onAddExisting, onClose, onCreate, onOpen, highlightedIndex, onRowsChange, activeDescendantId }: {
    query: string
    createHint?: string
    createOptions: CreateOptionsProps
    addExisting?: { title: string; when: string }
    onAddExisting: () => void
    onClose: () => void
    onCreate: (title: string) => void
    onOpen: (occ: ReturnType<typeof makeOcc>) => void
    highlightedIndex: number
    onRowsChange: (rows: { id: string; entryKey: string | null; activate: () => void }[], defaultIndex: number) => void
    activeDescendantId?: string
  }) => (
    <div data-testid="search-overlay">
      <span data-testid="overlay-query">{query}</span>
      <span data-testid="overlay-hint">{createHint}</span>
      <span data-testid="overlay-create-title">{createOptions.title}</span>
      <CreateOptions {...createOptions} />
      {addExisting && <button type="button" onClick={onAddExisting}>Add {addExisting.when} to {addExisting.title}</button>}
      <span data-testid="overlay-highlighted-index">{highlightedIndex}</span>
      <span data-testid="overlay-active-id">{activeDescendantId}</span>
      <button type="button" onClick={onClose}>overlay-close</button>
      <button type="button" onClick={() => onCreate('typed title')}>overlay-create</button>
      <button type="button" onClick={() => onOpen(makeOcc())}>overlay-open</button>
      {/* Stands in for SearchResults reporting a Create row plus one matching result — enough for the keyboard-nav tests to drive ArrowDown/ArrowUp/Enter against real rows instead of the empty-rows fallback. */}
      <button
        type="button"
        onClick={() => onRowsChange(
          [
            { id: 'search-option-create', entryKey: null, activate: () => onCreate(query) },
            { id: 'search-option-note', entryKey: 'note', activate: () => onOpen(makeOcc()) },
          ],
          0,
        )}
      >overlay-report-rows</button>
    </div>
  ),
}))

// Future so it survives the "never default to a past date" clamp unchanged.
const FUTURE = '2999-06-15'

setupStore()
const persistence = installFakePersistence()
const setMobile = setMediaQuery(false)

function renderSearchBar(newEntrySeed?: RouteSeed) {
  return render(
    <SidebarProvider>
      <SearchBar newEntrySeed={newEntrySeed} />
      <Toaster />
    </SidebarProvider>,
  )
}

/** Recovers the object a `useNavigate` call's functional `search` option would produce. */
function searchResultOf(call: unknown, prev: Record<string, unknown> = {}) {
  const { search } = call as { search: (p: Record<string, unknown>) => unknown }
  return search(prev)
}

beforeEach(() => {
  navigateMock.mockClear()
  searchMock.mockReturnValue({})
  paramsMock.mockReturnValue({})
  setCurrentDate(FUTURE)
  localStorage.clear()
  useStore.setState({ vaultLoading: false })
})

const entry = (slug: string) => useStore.getState().entries.get(testKey(slug))
const created = () => [...useStore.getState().entries.keys()]
const pressEnter = () => { fireEvent.keyDown(screen.getByPlaceholderText('Search or create…'), { key: 'Enter' }) }

// sonner removes a dismissed toast 200ms later. Outlive that timer, or it can fire
// after jsdom is gone and fail the run with "window is not defined".
afterAll(() => new Promise(resolve => setTimeout(resolve, 250)))

describe('SearchBar — closed state', () => {
  it('renders no overlay when sq is absent, with the New entry button always available', () => {
    renderSearchBar()

    expect(screen.queryByTestId('search-overlay')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New entry' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument()
  })

  it('says whether its results list is open', () => {
    renderSearchBar()
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false')
    cleanup()
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true')
  })

  it('opens the overlay via a replace-free navigation when the field is clicked', () => {
    renderSearchBar()
    fireEvent.click(screen.getByPlaceholderText('Search or create…'))

    expect(navigateMock).toHaveBeenCalledTimes(1)
    const call = navigateMock.mock.calls[0]![0] as { to: string }
    expect(call.to).toBe('.')
    expect(searchResultOf(call)).toEqual({ sq: '' })
  })

  it('keeps the typed query when the field is clicked while search is open', () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    fireEvent.click(screen.getByPlaceholderText('Search or create…'))

    const call = navigateMock.mock.calls[0]![0] as { to: string }
    expect(searchResultOf(call, { sq: 'groceries' })).toEqual({ sq: 'groceries' })
  })

  it('focuses the field and opens search from anywhere on the bar, but not from its buttons', () => {
    renderSearchBar()
    const field = screen.getByRole('combobox')
    fireEvent.click(screen.getByRole('button', { name: 'New entry' }))
    expect(field).not.toHaveFocus()
    navigateMock.mockClear()

    fireEvent.click(field.closest('.search-bar-wrap')!)

    expect(field).toHaveFocus()
    expect(searchResultOf(navigateMock.mock.calls[0]![0])).toEqual({ sq: '' })
  })

  it('creates a new, untitled entry (dated today) from the New entry button when nothing is typed', () => {
    renderSearchBar()
    fireEvent.click(screen.getByRole('button', { name: 'New entry' }))

    expect(navigateMock).toHaveBeenCalledWith({ ...newEntryRoute(undefined, { date: FUTURE }), replace: false })
  })

  it('defaults a new entry to today, not a past date the view is scrolled to', () => {
    setCurrentDate('2020-01-01')
    renderSearchBar()
    fireEvent.click(screen.getByRole('button', { name: 'New entry' }))

    const { date } = (navigateMock.mock.calls[0]![0] as { search: { date: string } }).search
    expect(date).toBe(fmtISO(new Date()))
  })
})

describe('SearchBar — open state', () => {
  it('shows the overlay once sq is present, even as an empty string', async () => {
    searchMock.mockReturnValue({ sq: '' })
    renderSearchBar()

    expect(await screen.findByTestId('search-overlay')).toBeInTheDocument()
    expect(screen.getByTestId('overlay-query')).toHaveTextContent('')
  })

  it('focuses the docked field on desktop once search opens, for opens that were not a click (e.g. a keyboard shortcut)', () => {
    searchMock.mockReturnValue({ sq: '' })
    setMobile(false)
    renderSearchBar()

    expect(screen.getByPlaceholderText('Search or create…')).toHaveFocus()
  })

  it('does not steal focus on mobile — the full-screen overlay focuses its own field', () => {
    searchMock.mockReturnValue({ sq: '' })
    setMobile(true)
    renderSearchBar()

    expect(screen.getByPlaceholderText('Search or create…')).not.toHaveFocus()
  })

  it('buffers typed input locally and replaces the URL query as it changes', () => {
    searchMock.mockReturnValue({ sq: '' })
    renderSearchBar()

    const input = screen.getByPlaceholderText('Search or create…')
    fireEvent.change(input, { target: { value: 'groceries' } })

    expect(input).toHaveValue('groceries')
    const call = navigateMock.mock.calls.at(-1)![0] as { to: string; replace: boolean }
    expect(call.to).toBe('.')
    expect(call.replace).toBe(true)
    expect(searchResultOf(call)).toEqual({ sq: 'groceries' })
  })

  it('shows a clear button once there is a query, which closes search entirely', () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    const call = navigateMock.mock.calls.at(-1)![0] as { to: string; replace: boolean }
    expect(call.replace).toBe(true)
    expect(searchResultOf(call, { sq: 'groceries' })).toEqual({ sq: undefined })
  })

  it('adds an entry from Enter when the query is non-empty, closing search and staying put', () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    pressEnter()

    expect(entry('groceries')?.items).toMatchObject([{ date: FUTURE, metadata: { done: false } }])
    expect(navigateMock).toHaveBeenCalledTimes(1)
    expect(searchResultOf(navigateMock.mock.calls[0]![0], { sq: 'groceries' })).toEqual({ sq: undefined })
  })

  it('dates the entry to the day in the URL, whatever the store says', () => {
    paramsMock.mockReturnValue({ date: '2999-07-01' })
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    pressEnter()
    expect(entry('groceries')?.items).toMatchObject([{ date: '2999-07-01' }])
  })

  it('adds one entry when Enter is pressed twice', () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    pressEnter()
    pressEnter()

    expect(created()).toEqual([testKey('groceries')])
    expect(navigateMock).toHaveBeenCalledTimes(1)
  })

  it('opens the form instead while the vaults are still loading', () => {
    useStore.setState({ vaultLoading: true })
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    pressEnter()

    expect(created()).toEqual([])
    expect(navigateMock).toHaveBeenCalledWith({ ...newEntryRoute('groceries', { date: FUTURE }), replace: true })
  })

  it('does not create an entry from Enter when the query is empty', () => {
    searchMock.mockReturnValue({ sq: '' })
    renderSearchBar()

    fireEvent.keyDown(screen.getByPlaceholderText('Search or create…'), { key: 'Enter' })
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('carries the typed query as the title when creating via the New entry button', () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    fireEvent.click(screen.getByRole('button', { name: 'New entry' }))

    expect(navigateMock).toHaveBeenCalledWith({ ...newEntryRoute('groceries', { date: FUTURE }), replace: true })
  })

  it('forwards the overlay\'s create and close callbacks', async () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    await screen.findByTestId('search-overlay')

    fireEvent.click(screen.getByRole('button', { name: 'overlay-create' }))
    expect(created()).toEqual([testKey('typed-title')])

    fireEvent.click(screen.getByRole('button', { name: 'overlay-close' }))
    const call = navigateMock.mock.calls.at(-1)![0] as { to: string; replace: boolean }
    expect(searchResultOf(call, { sq: 'groceries' })).toEqual({ sq: undefined })
  })

  it('opens the chosen occurrence with a replace navigation, so search does not reappear on back', async () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    await screen.findByTestId('search-overlay')
    fireEvent.click(screen.getByRole('button', { name: 'overlay-open' }))

    expect(navigateMock).toHaveBeenCalledWith({ ...entryRoute(makeOcc()), replace: true })
  })

  it('activates the highlighted row on Enter instead of always creating (issue #1124)', async () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    await screen.findByTestId('search-overlay')

    fireEvent.click(screen.getByRole('button', { name: 'overlay-report-rows' }))
    expect(screen.getByTestId('overlay-highlighted-index')).toHaveTextContent('0')

    // Default highlight is the Create row (index 0); ArrowDown moves to the
    // one reported result (index 1) without touching the input's own value.
    fireEvent.keyDown(screen.getByPlaceholderText('Search or create…'), { key: 'ArrowDown' })
    expect(screen.getByTestId('overlay-highlighted-index')).toHaveTextContent('1')
    expect(screen.getByTestId('overlay-active-id')).toHaveTextContent('search-option-note')

    navigateMock.mockClear()
    fireEvent.keyDown(screen.getByPlaceholderText('Search or create…'), { key: 'Enter' })
    expect(navigateMock).toHaveBeenCalledWith({ ...entryRoute(makeOcc()), replace: true })
  })

  describe('Enter on the title of an existing entry', () => {
    const occ = makeOcc({ entryKey: testKey('buy-groceries'), metadata: { title: 'Buy groceries', fileSlug: 'buy-groceries' } })
    const input = () => screen.getByPlaceholderText('Search or create…')
    const press = (key: string) => { fireEvent.keyDown(input(), { key }) }
    const opened = () => {
      const [call] = navigateMock.mock.calls.at(-1)! as [{ params?: { slug: string } }]
      return call.params?.slug
    }

    beforeEach(() => { seedStore([occ], makeRoots('buy-groceries', { title: 'Buy groceries' })) })

    it.each(['Buy groceries', 'buy groceries '])('opens it for "%s" before any results are in', query => {
      renderSearchBar()
      fireEvent.change(input(), { target: { value: query } })
      press('Enter')
      expect(opened()).toBe('buy-groceries')
    })

    it('still opens it when the rows shown are those of an earlier query', async () => {
      searchMock.mockReturnValue({ sq: '' })
      renderSearchBar()
      await screen.findByTestId('search-overlay')
      fireEvent.click(screen.getByRole('button', { name: 'overlay-report-rows' }))
      fireEvent.change(input(), { target: { value: 'Buy groceries' } })
      press('Enter')
      expect(opened()).toBe('buy-groceries')
    })

    it('creates when the Create row was picked with the arrow keys', async () => {
      searchMock.mockReturnValue({ sq: 'Buy groceries' })
      renderSearchBar()
      await screen.findByTestId('search-overlay')
      fireEvent.click(screen.getByRole('button', { name: 'overlay-report-rows' }))
      press('ArrowDown')
      press('ArrowUp')
      press('Enter')
      expect(created()).toEqual([testKey('buy-groceries'), testKey('buy-groceries-2')])
    })

    it('forgets the picked row once the text changes', async () => {
      searchMock.mockReturnValue({ sq: 'buy' })
      renderSearchBar()
      await screen.findByTestId('search-overlay')
      fireEvent.click(screen.getByRole('button', { name: 'overlay-report-rows' }))
      press('ArrowDown')
      fireEvent.change(input(), { target: { value: 'Buy stamps ' } })
      press('Enter')
      expect(entry('buy-stamps')?.root.title).toBe('Buy stamps')
    })
  })

  it.each([
    ['a future date', undefined, FUTURE, `Adds to ${fmtDay(new Date(2999, 5, 15))}`],
    ['a past date', undefined, '2000-01-01', 'Adds to today'],
    ['Unscheduled Tasks', { itemType: 'task', date: null }, FUTURE, 'Adds to Unscheduled Tasks'],
    ['Notes', { itemType: 'note' }, FUTURE, 'Adds to Notes'],
  ] as const)('tells the Create row where the entry goes: %s', async (_, seed, date, hint) => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    paramsMock.mockReturnValue({ date })
    renderSearchBar(seed)
    expect(await screen.findByTestId('overlay-hint')).toHaveTextContent(hint)
    paramsMock.mockReturnValue({})
  })

  it('names the default lists after the destination', async () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    seedStore([makeOcc({ entryKey: testKey('inbox') })], makeRoots('inbox', { title: 'Inbox' }))
    saveDefaultLists(TEST_VAULT, [testKey('inbox')])
    renderSearchBar({ itemType: 'note' })
    expect(await screen.findByTestId('overlay-hint')).toHaveTextContent('Adds to Notes · Inbox')
  })

  it('starts new entries from the seed the current screen gives', () => {
    renderSearchBar({ itemType: 'task', date: null })
    fireEvent.click(screen.getByRole('button', { name: 'New entry' }))
    expect(navigateMock).toHaveBeenCalledWith({ ...newEntryRoute(undefined, { itemType: 'task', date: null }), replace: false })
  })

  it('ArrowUp does not move past the first row', async () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    await screen.findByTestId('search-overlay')

    fireEvent.click(screen.getByRole('button', { name: 'overlay-report-rows' }))
    fireEvent.keyDown(screen.getByPlaceholderText('Search or create…'), { key: 'ArrowUp' })

    expect(screen.getByTestId('overlay-highlighted-index')).toHaveTextContent('0')
  })

  it('still creates on Enter when the highlighted row is the Create row', async () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    renderSearchBar()
    await screen.findByTestId('search-overlay')

    fireEvent.click(screen.getByRole('button', { name: 'overlay-report-rows' }))
    pressEnter()

    expect(created()).toEqual([testKey('groceries')])
  })

  it('docks to the top edge only on desktop with a non-empty query', () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    setMobile(false)
    const { container } = renderSearchBar()

    expect(container.querySelector('.z-30')).toHaveClass('fixed')
  })

  it('does not dock on mobile even with a query', () => {
    searchMock.mockReturnValue({ sq: 'groceries' })
    setMobile(true)
    const { container } = renderSearchBar()

    expect(container.querySelector('.z-30')).not.toHaveClass('fixed')
  })

  it('does not dock when the query is empty', () => {
    searchMock.mockReturnValue({ sq: '' })
    setMobile(false)
    const { container } = renderSearchBar()

    expect(container.querySelector('.z-30')).not.toHaveClass('fixed')
  })
})

describe('SearchBar — the options under the Create row', () => {
  const inbox = testKey('inbox')
  const tomorrow = fmtISO(addDays(new Date(), 1))
  const input = () => screen.getByPlaceholderText('Search or create…')
  // `hidden: true` below: under jsdom the closed drawer never ends its exit
  // animation, so the page behind it stays aria-hidden.
  const pickTomorrow = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /^Date: / }))
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }))
  }

  beforeEach(() => {
    setMobile(false)
    searchMock.mockReturnValue({ sq: 'Call mom' })
    seedStore([makeOcc({ entryKey: inbox, date: '', time: null })], makeRoots('inbox', { title: 'Inbox' }))
    saveDefaultLists(TEST_VAULT, [inbox])
  })

  it('sets the date, leaving the focus in the field for Enter', async () => {
    renderSearchBar()
    await pickTomorrow()
    expect(input()).toHaveFocus()
    expect(screen.getByRole('button', { hidden: true, name: `Date: ${fmtDay(addDays(new Date(), 1))}` })).toBeInTheDocument()
    pressEnter()
    expect(entry('call-mom')?.items).toMatchObject([{ date: tomorrow }])
    expect(entry('inbox')?.root.items).toEqual(['[[call-mom]]'])
  })

  it('takes the date off', async () => {
    renderSearchBar()
    fireEvent.click(await screen.findByRole('button', { name: /^Date: / }))
    fireEvent.click(screen.getByRole('button', { name: 'No date' }))
    pressEnter()
    expect(entry('call-mom')?.items).toMatchObject([{ date: '' }])
  })

  it('creates a list from the picker and files the entry on it', async () => {
    // jsdom has no layout: the suggestions only appear with a rect, and cmdk needs scrollIntoView.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 200, 30))
    Element.prototype.scrollIntoView = () => {}
    renderSearchBar()
    fireEvent.click(await screen.findByRole('button', { name: 'add to list' }))
    fireEvent.change(await screen.findByPlaceholderText('Find or create a list…'), { target: { value: 'Groceries' } })
    fireEvent.click((await screen.findByText('Groceries')).closest('[cmdk-item]')!)
    expect(entry('groceries')?.root.items).toEqual([])
    expect(input()).toHaveFocus()
    pressEnter()
    expect(entry('groceries')?.root.items).toEqual(['[[call-mom]]'])
    // The default list, Inbox, isn't named.
    expect(await screen.findByText(`Saved “Call mom” to Groceries, ${fmtDay(new Date(2999, 5, 15))}`)).toBeInTheDocument()
  })

  it('names the first of several picked lists in the toast and counts the rest', async () => {
    seedStore(
      ['inbox', 'shopping', 'chores', 'errands'].map(slug => makeOcc({ entryKey: testKey(slug), date: '', time: null })),
      new Map(['Inbox', 'Shopping', 'Chores', 'Errands'].flatMap(title => [...makeRoots(title.toLowerCase(), { title })])),
    )
    searchMock.mockReturnValue({ sq: 'Call mom' })
    saveDefaultLists(TEST_VAULT, [testKey('inbox')])
    renderSearchBar({ date: FUTURE, lists: ['inbox', 'shopping', 'chores', 'errands'].map(testKey) })
    pressEnter()
    expect(await screen.findByText(`Saved “Call mom” to Shopping +2, ${fmtDay(new Date(2999, 5, 15))}`)).toBeInTheDocument()
  })

  it('offers no "No date" when there is none to take off', async () => {
    renderSearchBar({ itemType: 'task', date: null })
    fireEvent.click(await screen.findByRole('button', { name: /^Date: / }))
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'No date' })).not.toBeInTheDocument()
  })

  it('offers no date for a note', async () => {
    renderSearchBar({ itemType: 'note' })
    expect(await screen.findByRole('button', { name: 'add to list' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Date: / })).not.toBeInTheDocument()
  })

  it('leaves out a default list that was removed', async () => {
    renderSearchBar()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Inbox' }))
    expect(input()).toHaveFocus()
    pressEnter()
    expect(entry('inbox')?.root.items).toEqual([])
  })

  it('carries what was set into the form', async () => {
    renderSearchBar()
    await pickTomorrow()
    fireEvent.click(screen.getByRole('button', { hidden: true, name: 'Remove Inbox' }))
    fireEvent.click(screen.getByRole('button', { hidden: true, name: 'New entry' }))
    expect(navigateMock).toHaveBeenLastCalledWith({ ...newEntryRoute('Call mom', { date: tomorrow, lists: [] }), replace: true })
  })

  describe('a date typed in the text', () => {
    const suggestion = (name: string | RegExp = /^Set date: /) => screen.queryByRole('button', { name })
    const type = async (text: string) => {
      fireEvent.change(input(), { target: { value: text } })
      await screen.findByTestId('search-overlay')
    }

    beforeEach(() => { useStore.getState().setLocalePrefs({ hour12: true }) })

    it('is applied on Enter and left out of the title', async () => {
      renderSearchBar()
      await type('Call plumber tomorrow 3pm')
      expect(suggestion()).not.toBeInTheDocument()
      expect(screen.getByTestId('overlay-create-title')).toHaveTextContent('Call plumber')
      expect(screen.getByTestId('overlay-hint')).toHaveTextContent(`Adds to ${fmtDay(addDays(new Date(), 1))}, 3:00 PM`)
      pressEnter()
      expect(entry('call-plumber')).toMatchObject({ root: { title: 'Call plumber' }, items: [{ date: tomorrow, time: '15:00' }] })
      expect(await screen.findByText(/^Saved “Call plumber” to .*, 3:00\sPM$/)).toBeInTheDocument()
    })

    it('is applied before the results have loaded', () => {
      renderSearchBar()
      fireEvent.change(input(), { target: { value: 'Call plumber tomorrow 3pm' } })
      pressEnter()
      expect(entry('call-plumber')).toMatchObject({ items: [{ date: tomorrow, time: '15:00' }] })
    })

    it('puts a weekday at the end on the coming one', async () => {
      renderSearchBar()
      await type('Call plumber Friday')
      pressEnter()
      expect(parseDateString(entry('call-plumber')?.items[0]?.date ?? '')?.getDay()).toBe(5)
    })

    it('is kept as text with "Keep as text"', async () => {
      renderSearchBar()
      await type('Call plumber tomorrow 3pm')
      fireEvent.click(screen.getByRole('button', { name: 'Keep as text' }))
      expect(input()).toHaveFocus()
      expect(input()).toHaveValue('Call plumber tomorrow 3pm')
      expect(screen.getByTestId('overlay-create-title')).toBeEmptyDOMElement()
      pressEnter()
      expect(entry('call-plumber-tomorrow-3pm')).toMatchObject({ root: { title: 'Call plumber tomorrow 3pm' }, items: [{ date: FUTURE }] })
    })

    it('stays in the title on Enter alone when it is only a suggestion', async () => {
      renderSearchBar()
      await type('Read Monday magazine')
      expect(suggestion()).toBeInTheDocument()
      pressEnter()
      expect(entry('read-monday-magazine')).toMatchObject({ root: { title: 'Read Monday magazine' }, items: [{ date: FUTURE }] })
    })

    it('is set with one tap when it is only a suggestion', async () => {
      renderSearchBar()
      await type('Read Monday magazine')
      fireEvent.click(suggestion()!)
      expect(input()).toHaveValue('Read magazine')
    })

    it('loses to a date picked by hand', async () => {
      renderSearchBar()
      await type('Call plumber tomorrow 3pm')
      fireEvent.click(screen.getByRole('button', { name: /^Date: / }))
      fireEvent.click(screen.getByRole('button', { name: 'No date' }))
      fireEvent.click(screen.getByRole('button', { hidden: true, name: 'New entry' }))
      expect(navigateMock).toHaveBeenLastCalledWith({ ...newEntryRoute('Call plumber', { date: null }), replace: true })
    })

    it('goes into the form with the title', async () => {
      renderSearchBar()
      await type('Call plumber tomorrow 3pm')
      fireEvent.click(screen.getByRole('button', { hidden: true, name: 'New entry' }))
      expect(navigateMock).toHaveBeenLastCalledWith({ ...newEntryRoute('Call plumber', { date: tomorrow, time: '15:00' }), replace: true })
    })

    it('creates even where the shorter title names an existing entry', async () => {
      renderSearchBar()
      await type('Inbox tomorrow')
      pressEnter()
      expect(entry('inbox-2')?.items).toMatchObject([{ date: tomorrow }])
    })

    it.each([
      ['the day on screen', undefined, `${fmtDay(new Date(2999, 5, 15))}, `],
      ['today on Unscheduled Tasks', { itemType: 'task', date: null }, 'Today, '],
    ] as const)('puts a time alone on %s', async (_, seed, day) => {
      renderSearchBar(seed)
      await type('Call plumber 3pm')
      expect(screen.getByRole('button', { name: /^Date: / })).toHaveTextContent(day.toLowerCase() === 'today, ' ? 'today' : day)
    })

    it('gives no date where the day cannot be read, and picks one from the toast', async () => {
      renderSearchBar()
      await type('Meeting next Friday 3pm')
      expect(screen.getByRole('button', { name: 'Date: No date' })).toBeInTheDocument()
      expect(suggestion()).not.toBeInTheDocument()
      pressEnter()
      expect(entry('meeting-next-friday-3pm')).toMatchObject({ root: { title: 'Meeting next Friday 3pm' }, items: [{ date: '' }] })
      fireEvent.click(await screen.findByRole('button', { name: 'Pick a day' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Tomorrow' }))
      expect(entry('meeting-next-friday-3pm')?.items).toMatchObject([{ date: tomorrow }])
    })

    it('offers no date for it either once kept as text', async () => {
      renderSearchBar()
      await type('Meeting next Friday 3pm')
      fireEvent.click(screen.getByRole('button', { name: 'Keep as text' }))
      expect(suggestion()).not.toBeInTheDocument()
      pressEnter()
      expect(entry('meeting-next-friday-3pm')?.items).toMatchObject([{ date: FUTURE }])
    })

    it('is left in a note', async () => {
      renderSearchBar({ itemType: 'note' })
      await type('Call plumber tomorrow 3pm')
      expect(suggestion()).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Keep as text' })).not.toBeInTheDocument()
      pressEnter()
      expect(entry('call-plumber-tomorrow-3pm')).toBeDefined()
    })
  })

  it('opens the form from "More details" on phones, replacing the search screen', async () => {
    setMobile(true)
    renderSearchBar()
    await pickTomorrow()
    fireEvent.click(screen.getByRole('button', { hidden: true, name: 'More details' }))
    expect(navigateMock).toHaveBeenLastCalledWith({ ...newEntryRoute('Call mom', { date: tomorrow }), replace: true })
    expect(entry('call-mom')).toBeUndefined()
  })

  it('leaves "More details" to the "+" on desktop', async () => {
    renderSearchBar()
    expect(await screen.findByRole('button', { name: 'add to list' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More details' })).not.toBeInTheDocument()
  })

  it('forgets what was set once the text is gone', async () => {
    renderSearchBar()
    await pickTomorrow()
    fireEvent.change(input(), { target: { value: '' } })
    fireEvent.change(input(), { target: { value: 'Buy milk' } })
    pressEnter()
    expect(entry('buy-milk')?.items).toMatchObject([{ date: FUTURE }])
  })
})

describe('SearchBar — the toast after adding', () => {
  const inbox = testKey('inbox')

  beforeEach(() => {
    searchMock.mockReturnValue({ sq: 'Call mom' })
    seedStore([makeOcc({ entryKey: inbox, date: '', time: null })], makeRoots('inbox', { title: 'Inbox', items: ['[[other]]'] }))
  })

  it('says where it went, and Undo removes it and its link on the default list, keeping later ones', async () => {
    saveDefaultLists(TEST_VAULT, [inbox])
    saveDefaultParticipants(TEST_VAULT, ['Alice'])
    renderSearchBar({ itemType: 'task', date: null })
    pressEnter()

    expect(entry('call-mom')?.items).toMatchObject([{ date: '', metadata: { participants: ['Alice'] } }])
    expect(entry('inbox')?.root.items).toEqual(['[[other]]', '[[call-mom]]'])
    expect(await screen.findByText('Saved “Call mom” to Unscheduled Tasks')).toBeInTheDocument()

    const now = useStore.getState().entries
    const list = now.get(inbox)!
    act(() => {
      useStore.getState().setData(new Map(now).set(inbox, { ...list, root: { ...list.root, items: [...list.root.items, '[[later]]'] } }))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(entry('call-mom')).toBeUndefined()
    expect(persistence.deletes).toEqual([testKey('call-mom')])
    expect(entry('inbox')?.root.items).toEqual(['[[other]]', '[[later]]'])
  })

  it('says once that entries kept on this device live in the browser', async () => {
    useStore.setState({ vaults: [{ id: TEST_VAULT, name: 'This device', kind: 'device' }] })
    renderSearchBar()
    pressEnter()
    const hint = 'Kept only in this browser until you connect a folder.'
    expect(await screen.findByText(hint)).toBeInTheDocument()
    cleanup()
    renderSearchBar()
    pressEnter()
    expect(await screen.findByRole('button', { name: 'Open' })).toBeInTheDocument()
    expect(screen.queryByText(hint)).not.toBeInTheDocument()
  })

  it('names the folder in the toast and the Create row only when there is more than one', async () => {
    const folder = (id: string, name: string) => ({ id, name, kind: 'local' as const })
    useStore.setState({ vaults: [folder(TEST_VAULT, 'Personal'), folder('other', 'Shared with Alex')] })
    renderSearchBar({ date: FUTURE })
    expect(await screen.findByTestId('overlay-hint')).toHaveTextContent(`Adds to ${fmtDay(new Date(2999, 5, 15))}, in Personal`)
    expect(screen.getByText('in Personal')).toBeInTheDocument()
    pressEnter()
    expect(await screen.findByText(`Saved “Call mom” to ${fmtDay(new Date(2999, 5, 15))}, in Personal`)).toBeInTheDocument()
    cleanup()
    useStore.setState({ vaults: [folder(TEST_VAULT, 'Personal'), { id: 'sub', name: 'Holidays', kind: 'subscription' as never }] })
    renderSearchBar({ date: FUTURE })
    expect(await screen.findByTestId('overlay-hint')).not.toHaveTextContent('Personal')
    expect(screen.queryByText(/^in /)).not.toBeInTheDocument()
  })

  it('cuts a long title short in the toast', async () => {
    searchMock.mockReturnValue({ sq: 'x'.repeat(100) })
    renderSearchBar()
    pressEnter()
    expect(await screen.findByText(`Saved “${'x'.repeat(39)}…” to ${fmtDay(new Date(2999, 5, 15))}`)).toBeInTheDocument()
  })

  it('opens the entry from Open', async () => {
    renderSearchBar()
    pressEnter()
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }))
    expect(navigateMock).toHaveBeenLastCalledWith(expect.objectContaining({ params: { vault: TEST_VAULT, slug: 'call-mom' } }))
  })

  it('says when the filter hides the entry, and offers to show it', async () => {
    useStore.setState({ showTasks: false })
    renderSearchBar()
    pressEnter()
    expect(await screen.findByText(`Saved “Call mom” to ${fmtDay(new Date(2999, 5, 15))}. Hidden by your filter`)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(useStore.getState().showTasks).toBe(true)
  })
})

describe('SearchBar — adding a date to the entry the text names', () => {
  const dentist = makeRoots('dentist', { title: 'Dentist' })
  const past = { date: '2020-03-02', time: '09:00', source: 'explicit' as const, entryKey: testKey('dentist'), id: 'a', metadata: { participants: ['Sam'] } }
  const add = () => screen.queryByRole('button', { name: /^Add .* to Dentist$/ })
  const type = async (sq: string) => {
    searchMock.mockReturnValue({ sq })
    renderSearchBar()
    await screen.findByTestId('search-overlay')
  }

  it('gives that entry another occurrence on the typed date instead of a second file, and Undo takes it back', async () => {
    seedStore([past], dentist)
    await type('dentist today 3pm')
    fireEvent.click(add()!)

    expect(created()).toEqual([testKey('dentist')])
    expect(entry('dentist')?.items).toMatchObject([past, { date: fmtISO(new Date()), time: '15:00', metadata: { participants: ['Sam'] } }])

    const toast = (await screen.findByText('Added today, 15:00 to “Dentist”')).closest('li')!
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }))
    expect(entry('dentist')?.items).toEqual([past])
  })

  it('does that on Enter when the text names a date', async () => {
    seedStore([past], dentist)
    await type('dentist today 3pm')
    pressEnter()

    expect(created()).toEqual([testKey('dentist')])
    expect(entry('dentist')?.items).toHaveLength(2)
  })

  it('keeps the entry\'s usual time when none is typed', async () => {
    seedStore([past], dentist)
    await type('dentist')
    fireEvent.click(add()!)

    expect(entry('dentist')?.items[1]).toMatchObject({ date: FUTURE, time: '09:00' })
  })

  it('dates an open task that has no date, rather than leaving it in Unscheduled', async () => {
    seedStore([{ ...past, date: '', time: null, metadata: { participants: [], done: false } }], dentist)
    await type('dentist')
    fireEvent.click(add()!)

    expect(entry('dentist')?.items).toMatchObject([{ id: 'a', date: FUTURE, metadata: { done: false } }])
  })

  it.each([
    ['a note', { ...past, date: '', time: null }],
    ['an entry already on that day', { ...past, date: FUTURE }],
  ])('offers nothing for %s', async (_, item) => {
    seedStore([item], dentist)
    await type('dentist')

    expect(add()).not.toBeInTheDocument()
  })
})
