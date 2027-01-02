import { useCallback, useDeferredValue, useEffect, useMemo, useState, type RefObject } from 'react'
import { CalendarPlus, Plus } from 'lucide-react'
import BeforeTyping from './BeforeTyping'
import CreateOptions, { type CreateOptionsProps } from './CreateOptions'
import type { Occurrence } from '@/types'
import FileResultsList, { type FileSearchResult } from './FileResultsList'
import { namesEntry } from '@/fileOccurrence'
import { cn } from '@/lib/cn'

/** One keyboard-navigable row: the Create row, the row adding a date to the entry the text names (both entryKey null), or a result row. */
export interface SearchRow {
  id:       string
  entryKey: string | null
  activate: () => void
}

interface Props {
  query: string
  onOpen: (occ: Occurrence) => void
  onCreate: (title: string) => void
  /** Where the entry goes, in the Create row's accessible name. `createOptions` shows it. */
  createHint?: string
  /** The line under the Create row. */
  createOptions?: CreateOptionsProps
  /** Offered when the text names an entry that can take another date, instead of creating a second one. */
  /** `preferred`: the text names a date, so Enter adds it there rather than creating. */
  addExisting?: { title: string; when: string; preferred?: boolean }
  onAddExisting?: () => void
  /** Scroll container the results virtualizer measures against — owned by SearchOverlay. */
  scrollRef: RefObject<HTMLDivElement | null>
  /** Index into the combined Create+results row list that the keyboard currently highlights. */
  highlightedIndex?: number
  /**
   * Reports the combined row list and the index it defaults to (an exact,
   * case-insensitive title match if there is one, else the Create row) up to
   * the input that owns `highlightedIndex` — see -searchBar.tsx.
   */
  onRowsChange?: (rows: SearchRow[], defaultIndex: number) => void
}

/**
 * Shared results body for search: a "Create" row followed by the file-granular
 * results list, or `BeforeTyping` while there's no query. Used by both the desktop popover
 * (FilterOverlay) and the mobile full-screen layer (MobileSearchOverlay).
 */
export default function SearchResults(props: Props) {
  const { onOpen, onCreate, createHint, createOptions, addExisting, onAddExisting, scrollRef, onRowsChange } = props
  const query = props.query.trim()
  const title = createOptions?.title ?? query
  const highlightedIndex = props.highlightedIndex ?? -1
  // Which query `results` answer: they trail `query`, and "no matches" is only
  // true once they have caught up.
  const [{ results, forQuery }, setFound] = useState<{ results: FileSearchResult[]; forQuery: string }>({ results: [], forQuery: '' })
  const handleResults = useCallback((results: FileSearchResult[], forQuery: string) => { setFound({ results, forQuery }) }, [])
  // The input and the Create row follow `query` with each keystroke; the
  // ranked list gets a deferred copy, so it re-renders in an interruptible
  // background pass that the next keystroke abandons rather than waits for.
  // '' on mount: the overlay mounts on the first keystroke, and that one
  // shouldn't wait for the list either.
  const deferredQuery = useDeferredValue(query, '')

  const rows = useMemo<SearchRow[]>(() => {
    const list: SearchRow[] = []
    if (query && addExisting) list.push({ id: 'search-option-add-date', entryKey: null, activate: () => onAddExisting?.() })
    if (query) list.push({ id: 'search-option-create', entryKey: null, activate: () => onCreate(query) })
    for (const r of results) list.push({ id: `search-option-${r.entry.entryKey}`, entryKey: r.entry.entryKey, activate: () => onOpen(r.occ) })
    return list
  }, [query, results, addExisting, onAddExisting, onCreate, onOpen])

  // The preferred add-date row wins the default highlight, then an exact
  // (case-insensitive) title match; otherwise it's the Create row — which is also what a phone's Enter key needs to hit
  // when there's no exact match, since there's no arrow key to move off it.
  const defaultIndex = useMemo(() => {
    if (!query || addExisting?.preferred) return 0
    const i = results.findIndex(r => namesEntry(query, r.entry.title))
    const create = addExisting ? 1 : 0
    return i >= 0 ? create + i + 1 : create
  }, [query, results, addExisting])

  // An effect, not an inline call during render: onRowsChange reaches into a
  // strict ancestor's state (-searchBar.tsx owns highlightedIndex), and
  // setting another component's state mid-render is the one thing React
  // doesn't tolerate from the "adjust state during render" pattern.
  useEffect(() => { onRowsChange?.(rows, defaultIndex) }, [rows, defaultIndex, onRowsChange])

  const highlighted = rows[highlightedIndex]
  const noMatch = !!query && !addExisting && forQuery === query && deferredQuery === query && !results.length
  const createPicked = highlighted?.id === 'search-option-create'
  const addPicked = highlighted?.id === 'search-option-add-date'

  return (
    <div className="flex flex-col lg:max-w-3xl lg:mx-auto">
      {/* Shown between the Create row and the results, but outside the listbox,
          which may only hold options. First in the DOM so Tab reaches it before
          the results. */}
      {query && createOptions && <div className="order-2 px-3.5"><CreateOptions {...createOptions} /></div>}
      {!query && <BeforeTyping onOpen={onOpen} />}
      <div className="contents" id="search-results" role="listbox" aria-label="Search results">
        {query && addExisting && (
          <div className="order-1 px-3.5 pt-2">
            <button
              type="button"
              role="option"
              aria-selected={addPicked}
              id="search-option-add-date"
              className="group flex w-full items-center gap-2.5 px-3 py-3 rounded-[20px] bg-card text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={onAddExisting}
            >
              <span className={cn(
                'grid size-8 shrink-0 place-items-center rounded-full group-active:opacity-70 transition-colors',
                addPicked ? 'bg-add text-add-foreground' : 'bg-muted text-muted-foreground',
              )}>
                <CalendarPlus size={18} />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[1.03125rem] font-medium text-foreground">Add date to existing "{addExisting.title}"</span>
                <span className="block truncate text-sm text-muted-foreground">{addExisting.when}</span>
              </span>
            </button>
          </div>
        )}
        {query && (
          <div className={cn('order-1 px-3.5', addExisting ? 'pt-1.5' : 'pt-2')}>
            {/* The top of the new entry's sheet; CreateOptions is the rest of it,
                drawn apart because a listbox may only hold options. */}
            <button
              type="button"
              role="option"
              aria-selected={createPicked}
              id="search-option-create"
              className={cn(
                'group flex w-full items-center gap-2.5 px-3 pt-3 pb-2 rounded-t-[20px] bg-card cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                !createOptions && 'rounded-b-[20px] pb-3',
              )}
              onClick={() => onCreate(query)}
              aria-label={createHint ? `Create "${title}". ${createHint}` : `Create "${title}"`}
            >
              {/* Filled while Enter creates. */}
              <span className={cn(
                'grid size-8 shrink-0 place-items-center rounded-full group-active:opacity-70 transition-colors',
                createPicked ? 'bg-add text-add-foreground' : 'bg-muted text-muted-foreground',
              )}>
                <Plus size={18} />
              </span>
              <span className="min-w-0 truncate text-left text-[1.03125rem] font-medium text-foreground">Create "{title}"</span>
            </button>
          </div>
        )}

        <div className="order-3">
          <FileResultsList
            query={query && deferredQuery}
            onOpen={onOpen}
            scrollRef={scrollRef}
            onResultsChange={handleResults}
            highlightedEntryKey={highlighted?.entryKey ?? null}
          />
        </div>
      </div>
      {/* Outside the listbox, which may only hold options. Always mounted, so the
          text is announced when it appears. */}
      <div role="status" className={cn('order-4 px-3.5', noMatch && 'pt-3 pb-2')}>
        {noMatch && <p className="break-words px-3 text-sm text-muted-foreground">No entries match “{query}”</p>}
      </div>
    </div>
  )
}
