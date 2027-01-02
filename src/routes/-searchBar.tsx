/**
 * The `_app` shell's topbar search field, and the trigger that mounts the
 * search overlay beneath it.
 *
 * Lives in `routes/`, not `components/`: it lazy-loads `@/search` and reads
 * `@/calendar`'s current date, and `_app.tsx` is its only caller — which is
 * what CLAUDE.md's placement rule asks for. Sitting in `components/` it was
 * the back-edge of two cycles at once (`components → search → components`,
 * `components → calendar → components`): a leaf-UI directory that features
 * import, importing those features back.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { Search, Plus, X } from 'lucide-react'
import { Button } from '@/components/primitives/button'
import { IconButton } from '@/components/primitives/icon-button'
import { Input } from '@/components/primitives/input'
import { newEntryRoute, type RouteSeed } from '@/entryRoute'
import { fileEntries, namesEntry } from '@/fileOccurrence'
import type { EntryKey } from '@/fileIO'
import { newEntryLists, newEntryVault, scheduleEntry } from '@/newEntry'
import { useStore } from '@/store'
import { typedDate } from '@/typedDate'
import { getFom } from '@/storeBridge'
import { useOpenEntry, useToday } from '@/hooks'
import { flashEntry, useCurrentDate } from '@/calendar'
import { fmtISO } from '@/model'
import { useSidebar } from '@/components/ui/sidebar'
import { cn } from '@/lib/cn'
import type { SearchRow } from '@/search'
import type { Roots } from '@/types'
import { lazyChunk } from './-lazyChunk'
import { destination, folderName, useExistingMatch, useQuickAdd } from './-quickAdd'

// Lazy: SearchResults/FileResultsList pull in enough weight that they
// shouldn't sit on the agenda's cold-start critical path — deferred until
// search is actually opened.
const SearchOverlay = lazyChunk(() => import('@/search').then(m => m.SearchOverlay))

const DatePickerDialog = lazyChunk(() => import('@/pickers').then(m => m.DatePickerDialog))

const NO_CHOICE: RouteSeed = {}

// A new entry defaults to today rather than a past date the view happens to
// be scrolled to; a future date is kept, since browsing ahead is deliberate.
function newEntryDate(currentDate: string) {
  const today = fmtISO(new Date())
  return currentDate < today ? today : currentDate
}

/** Where the entry goes, then the lists it joins, for the Create row's accessible name. */
function createHint(seed: RouteSeed, where: string, folder: string | undefined, roots: Roots) {
  const vaultId = newEntryVault(seed.vault)
  const lists = vaultId ? newEntryLists(vaultId, roots, seed).map(key => roots.get(key)!.title) : []
  return [`Adds to ${where}${folder ? `, in ${folder}` : ''}`, ...lists].join(' · ')
}

/** `newEntrySeed`: see `ViewChrome`. */
export default function SearchBar({ newEntrySeed }: { newEntrySeed?: RouteSeed }) {
  // sq present (even as '') = search overlay open; sq value = current query.
  const { sq } = useSearch({ from: '/_app' })
  const navigate = useNavigate()
  const openEntry = useOpenEntry()
  // Day, Week and Month own their date in the URL. The store's copy is reset to
  // today when a vault loads, so after a reload it isn't the day on screen.
  const { date: routeDate } = useParams({ strict: false })
  const viewDate = useCurrentDate()
  const currentDate = routeDate ?? viewDate
  const { isMobile, open: sidebarOpen } = useSidebar()

  const searchOpen = sq !== undefined
  const urlQuery = sq ?? ''
  const inputRef = useRef<HTMLInputElement>(null)
  const overlayInputRef = useRef<HTMLInputElement>(null)

  // Desktop only: clicking this field is normally what opens search, so
  // focus already lands here as a side effect of the click. A non-click open
  // (the global Cmd/Ctrl+K and "/" shortcuts in __root.tsx, or restoring
  // `sq` from browser history) has no such side effect, so it's driven here
  // instead. Mobile's own full-screen overlay handles its focus itself (see
  // SearchOverlay's useFocusTrap) — doing it again here would steal focus
  // from its input onto this now-hidden one.
  useEffect(() => {
    if (searchOpen && !isMobile) inputRef.current?.focus()
  }, [searchOpen, isMobile])

  // The input's displayed value is buffered in local state rather than read
  // straight from `sq`, because router search-param updates land through an
  // async transition. Deriving the controlled value from `sq` directly means
  // a keystroke's onChange fires, then — a tick later — the transition
  // commits and re-renders with a value that (briefly, mid-flight) doesn't
  // match what's already in the DOM, forcing a real value write that resets
  // the cursor to the end. Local state updates synchronously with the
  // keystroke, so the DOM value and cursor never get second-guessed.
  // `syncedUrlQuery` records which `sq` the local buffer was last derived
  // from, so a genuinely external change (opening, closing, browser
  // back/forward) is still picked up — this is React's "adjust state during
  // render" pattern, not an effect, so there's no extra tick where the two
  // could disagree.
  const [filterState, setFilterState] = useState(() => ({ query: urlQuery, syncedUrlQuery: urlQuery }))
  if (urlQuery !== filterState.syncedUrlQuery) {
    setFilterState({ query: urlQuery, syncedUrlQuery: urlQuery })
  }
  const filterQuery = filterState.query

  // Docked to the top of the screen — replacing the main topbar rather than
  // stacking below it — instead of at the screen's bottom edge, once the
  // results panel is showing (SearchOverlay's desktop branch renders under
  // this exact condition — see its `showing`) on non-mobile widths: an
  // on-screen keyboard — e.g. a landscape iPad, which hits this same
  // isMobile breakpoint — rises from the bottom and would otherwise cover
  // the very bar it's meant to be typed into. Keyed off the same isMobile
  // flag as the panel, not a separate touch check, so the two can't disagree.
  const dockTop = searchOpen && !isMobile && !!filterQuery

  function openSearch() {
    // Keeps a query already typed: clicking the field while search is open must not clear it.
    void navigate({ to: '.' as const, search: (prev: { sq?: string }) => ({ ...prev, sq: prev.sq ?? '' }) })
  }

  // The row the arrow keys moved to. Null (typing resets it) leaves the
  // highlight on the default row and Enter to the text itself.
  const [pickedId, setPickedId] = useState<string | null>(null)

  function setQuery(value: string) {
    setPickedId(null)
    setFilterState(prev => ({ query: value, syncedUrlQuery: prev.syncedUrlQuery }))
    // replace: true so typing doesn't spam the history stack
    void navigate({ to: '.' as const, search: (prev: Record<string, unknown>) => ({ ...prev, sq: value }), replace: true })
  }

  const closeSearch = useCallback(() => {
    // What had focus (the clear button, the backdrop) is about to unmount. Not
    // on mobile, where focusing the field would bring the keyboard back up.
    if (!isMobile) inputRef.current?.focus()
    void navigate({ to: '.' as const, search: (prev: Record<string, unknown>) => ({ ...prev, sq: undefined }), replace: true })
  }, [navigate, isMobile])

  // useCallback: these are relied on as *stable* identities by the
  // row-reporting effect in SearchResults (its `rows` memo closes over them),
  // so a fresh function reference here on every render would make `rows`
  // "change" every render too, which would re-trigger handleRowsChange below
  // forever — not a visible bug, but a permanent render loop between this
  // component and the lazy-loaded overlay.
  const handleOpen = useCallback((occ: Parameters<typeof openEntry>[0]) => {
    // replace: true so the transient "search open" entry is overwritten
    // rather than left behind — back from the entry goes straight to the
    // pre-search page instead of reopening the overlay.
    void openEntry(occ, undefined, { replace: true })
  }, [openEntry])

  // What was set under the Create row, for this entry only: it goes with the text.
  const [choice, setChoice] = useState(NO_CHOICE)
  // "Keep as text": the typed date stays in the title, until the text is cleared.
  const [keepText, setKeepText] = useState(false)
  if (!filterQuery.trim() && (choice !== NO_CHOICE || keepText)) {
    setChoice(NO_CHOICE)
    setKeepText(false)
  }

  function handleChoice(next: RouteSeed, title?: string) {
    if (title !== undefined) setQuery(title)
    setChoice(prev => ({ ...prev, ...next }))
    // Setting up a new entry picks its row, even where the text names an existing one.
    setPickedId('search-option-create')
  }

  // One result for the Create row, its accessible name, the toast and the entry,
  // so the four can't name different days. A date typed in the text is applied
  // when it is certain (see `typedDate`); one picked by hand wins over it.
  const date = newEntryDate(currentDate)
  const today = useToday()
  const start = useMemo(() => newEntrySeed ?? { date }, [newEntrySeed, date])
  const base = useMemo(() => ({ ...start, ...choice }), [start, choice])
  const resolve = useCallback((text: string) => {
    const typed = keepText || base.itemType === 'note' ? null : typedDate(text, today)
    if (!typed?.auto) return { title: text, seed: base, applied: false }
    const typedSeed = { date: typed.date === null ? null : typed.date ?? start.date ?? fmtISO(today), ...(typed.time && { time: typed.time }) }
    return { title: typed.title, seed: { ...start, ...typedSeed, ...choice }, applied: true, unreadDay: typed.date === null }
  }, [keepText, base, today, start, choice])
  const resolved = useMemo(() => resolve(filterQuery.trim()), [resolve, filterQuery])
  const seed = resolved.seed
  const hour12 = useStore(s => s.localePrefs.hour12)
  const where = destination(seed, hour12)
  const existing = useExistingMatch(searchOpen ? resolved.title.trim() : '', seed)
  const folder = useStore(s => folderName(seed, s.vaults))
  const hint = useStore(s => searchOpen ? createHint(seed, where, folder, s.roots) : undefined)

  const openForm = useCallback((text: string, replace = true) => {
    const { title, seed } = resolve(text.trim())
    void navigate({
      ...newEntryRoute(title.trim() || undefined, seed),
      replace,
    })
  }, [navigate, resolve])

  // The entry whose day is being picked from its toast.
  const [dayFor, setDayFor] = useState<EntryKey | null>(null)
  const { quickAdd, addToExisting } = useQuickAdd()
  // Emptied now rather than when the navigation lands, so a second Enter
  // finds nothing to act on.
  const finishAdding = useCallback(() => {
    setFilterState(prev => ({ ...prev, query: '' }))
    closeSearch()
  }, [closeSearch])
  const handleCreate = useCallback((title: string) => {
    const { title: created, seed, unreadDay } = resolve(title.trim())
    if (!quickAdd(created.trim(), seed, unreadDay && seed.date === null ? setDayFor : undefined)) {
      openForm(title)
      return
    }
    finishAdding()
  }, [quickAdd, openForm, finishAdding, resolve])
  const addExisting = useMemo(() => existing ? {
    title: existing.occ.metadata.title,
    when: destination({ date: existing.date, time: existing.time ?? undefined }, hour12),
    preferred: resolved.applied,
  } : undefined, [existing, hour12, resolved.applied])
  const handleAddExisting = useCallback(() => {
    if (!existing) return
    addToExisting(existing)
    finishAdding()
  }, [existing, addToExisting, finishAdding])

  // Keyboard row nav: ArrowUp/Down pick a row, Enter acts on it. Lives here
  // (view-local, not store.ts — invariant 5) because it's the one state both
  // this component's own input and SearchOverlay's mobile input need, as well
  // as SearchResults for rendering the highlight.
  const [{ rows, defaultIndex }, setRowState] = useState<{ rows: SearchRow[]; defaultIndex: number }>({ rows: [], defaultIndex: 0 })
  const pickedIndex = rows.findIndex(r => r.id === pickedId)
  const highlightedIndex = pickedIndex >= 0 ? pickedIndex : defaultIndex

  const handleRowsChange = useCallback((newRows: SearchRow[], newDefaultIndex: number) => {
    setRowState({ rows: newRows, defaultIndex: newDefaultIndex })
  }, [])

  function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
      e.preventDefault()
      const next = rows[highlightedIndex + (e.key === 'ArrowDown' ? 1 : -1)]
      if (next) setPickedId(next.id)
    } else if (e.key === 'Enter' && e.currentTarget.value.trim()) {
      e.preventDefault()
      const picked = rows[pickedIndex]
      if (!picked) openOrCreate(e.currentTarget.value)
      // Not its `activate`: rows trail a render behind, so it could apply a date just kept as text.
      else if (picked.id === 'search-option-create') handleCreate(e.currentTarget.value)
      else picked.activate()
    }
  }

  /**
   * Enter with no row picked: open the entry the text names, add the typed date
   * to the one it names without it, else create it.
   * Asks the store rather than `rows`, which trail the typing (and are empty
   * until the overlay has loaded) — a stale list would create a duplicate.
   */
  function openOrCreate(query: string) {
    const entry = fileEntries(useStore.getState().roots).find(e => namesEntry(query, e.title))
    const occ = entry && getFom().get(entry.entryKey)
    if (occ) handleOpen(occ)
    else if (addExisting?.preferred) handleAddExisting()
    else handleCreate(query)
  }

  const activeDescendantId = rows[highlightedIndex]?.id

  return (
    <div
      role="search"
      className={cn(
        'z-30 pointer-events-none',
        dockTop
          ? cn('fixed top-0 right-0 transition-[left] duration-200 ease-linear', sidebarOpen ? 'left-[var(--sidebar-width)]' : 'left-0')
          : 'shrink-0 relative',
      )}
    >
      {/* Softens the edge where the list above is clipped. Only docked at the
          bottom: nothing scrolls up behind a top-docked bar. */}
      {!dockTop && (
        <div className="absolute inset-x-0 bottom-full h-5 bg-gradient-to-b from-transparent to-background pointer-events-none" />
      )}

      <div className={cn(
        'relative z-search-bar bg-background px-3.5 pb-[var(--search-bottom-inset)] flex flex-col gap-2',
        // Docked: clear the OS chrome from the true top edge, same as the
        // mobile overlay's own row, and symmetric with the bottom padding
        // below. Undocked: plain fixed spacing under whatever sits above
        // it (the app topbar handles its own inset).
        dockTop ? 'pt-[var(--search-top-inset)]' : 'pt-3.5',
      )}>
        {/* The bar's padding and icon act as the field; its buttons keep their own actions. */}
        {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a bigger pointer target for the field; keyboards tab to it */}
        <div
          className="search-bar-wrap w-full max-w-xl mx-auto"
          onClick={e => {
            if ((e.target as Element).closest('input, button')) return
            inputRef.current?.focus()
            if (!searchOpen) openSearch()
          }}
        >
          <Search size={15} className="shrink-0 stroke-card-foreground fill-none" />
          {/*
           * Mobile: onClick opens the full-screen overlay (router push).
           * Desktop: typing directly updates sq via onChange (router replace).
           */}
          <Input
            ref={inputRef}
            id="filterInput"
            data-search-field
            variant="ghost"
            className="flex-1 min-w-0 placeholder:text-card-foreground"
            placeholder="Search or create…"
            role="combobox"
            aria-expanded={searchOpen && !!filterQuery.trim()}
            aria-controls="search-results"
            aria-activedescendant={activeDescendantId}
            value={filterQuery}
            onClick={openSearch}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
          />
          {filterQuery && (
            <IconButton variant="ghost" className="w-7 h-7 text-muted-foreground" label="Clear search" onClick={closeSearch}>
              <X size={13} />
            </IconButton>
          )}
          <Button
            size="icon"
            className="relative before:absolute before:-inset-[6.5px] before:content-[''] w-[36px] h-[36px] rounded-full shrink-0 bg-add text-add-foreground hover:bg-add-hover transition-transform hover:scale-[1.08] active:scale-[.93] [&_svg]:size-4"
            aria-label="New entry"
            onClick={() => openForm(filterQuery, searchOpen)}
          ><Plus size={16} /></Button>
        </div>
      </div>

      {/* Full-screen layer on mobile/tablet, popover + scoped backdrop on desktop.
          After the bar, so Tab goes from the field into it. */}
      {searchOpen && (
        <Suspense fallback={null}>
          <SearchOverlay
            open={searchOpen}
            query={filterQuery}
            onQueryChange={setQuery}
            onClose={closeSearch}
            onOpen={handleOpen}
            onCreate={handleCreate}
            createHint={hint}
            addExisting={addExisting}
            onAddExisting={handleAddExisting}
            createOptions={{
              query: filterQuery,
              seed,
              title: resolved.applied ? resolved.title : undefined,
              onKeepText: resolved.applied ? () => { setKeepText(true); setPickedId('search-option-create') } : undefined,
              destination: where,
              folder,
              onChange: handleChoice,
              focusInput: () => { (overlayInputRef.current ?? inputRef.current)?.focus() },
              // The phone's full-screen search covers the "+".
              onMoreDetails: isMobile ? () => { openForm(filterQuery) } : undefined,
            }}
            inputRef={overlayInputRef}
            highlightedIndex={highlightedIndex}
            onRowsChange={handleRowsChange}
            activeDescendantId={activeDescendantId}
            onInputKeyDown={handleInputKeyDown}
          />
        </Suspense>
      )}

      {dayFor && (
        <Suspense fallback={null}>
          <DatePickerDialog
            open
            initialDate={fmtISO(today)}
            onConfirm={day => { scheduleEntry(dayFor, day); flashEntry(dayFor) }}
            onClose={() => { setDayFor(null) }}
          />
        </Suspense>
      )}
    </div>
  )
}
