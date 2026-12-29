import { useEffect, useMemo, type RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { Occurrence } from '@/types'
import { fileEntries } from '@/fileOccurrence'
import { OccurrenceCard } from '@/components'
import { VirtualRows } from '@/components/primitives/virtual-rows'
import { SurfaceButton } from '@/components/primitives/surface-button'
import { useStore } from '@/store'
import { useFileOccurrenceMap } from '@/hooks'
import { EnterHint } from './EnterHint'
import { searchEntries, highlightParts } from './searchMatch'
import { buildResolveIndex } from '@/wikilinks'
import { cn } from '@/lib/cn'

export interface FileSearchResult {
  entry:    { entryKey: string; title: string }
  occ:      Occurrence
  listedOn: string[]
  /** Matching body line, when the match needed the body. */
  snippet?: string
}

interface Props {
  query: string
  onOpen: (occ: Occurrence) => void
  /** Scroll container the virtualizer measures against — owned by the caller (SearchOverlay). */
  scrollRef: RefObject<HTMLDivElement | null>
  /** entryKey of the row the keyboard currently has highlighted, or null when none of these results is (e.g. the Create row is highlighted instead). */
  highlightedEntryKey?: string | null
  /** Reports the current ranked results up to SearchResults whenever they change, so it can build the combined Create+results row list for keyboard nav. */
  onResultsChange?: (results: FileSearchResult[]) => void
}

// A plain OccurrenceCard (min-h-13.5 = 54px) + the 6px gap between sheets.
// Rows with a snippet are taller; the virtualizer measures those.
// Update if the card padding/gap changes.
const ROW_H = 60

/**
 * Deduped, file-granular search results for the bottom-bar filter overlay.
 *
 * Shows one agenda OccurrenceCard per matching file (one representative
 * occurrence per file from fileOccurrenceMap), so no duplicates when a file
 * has multiple occurrences in the range.
 * Matching is `searchEntries` (title, tags, body); body hits show a snippet.
 */
export default function FileResultsList(props: Props) {
  'use no memo' // TanStack Virtual's useVirtualizer() returns imperative
  // methods over mutable internal state, which the compiler can't safely
  // memoize around — react-hooks/incompatible-library. The compiler already
  // auto-skips memoizing this function for the same reason, so this directive
  // is explicit documentation rather than a functional change; the eslint
  // warning here is expected and permanent, see eslint.config.js.
  const { query, onOpen, scrollRef, onResultsChange } = props
  const highlightedEntryKey = props.highlightedEntryKey ?? null
  const roots     = useStore(s => s.roots)
  const occBySlug = useFileOccurrenceMap()
  const backlinks = useStore(s => s.backlinks)

  const linkIndex = useMemo(() => buildResolveIndex(roots), [roots])

  const results = useMemo(() => {
    if (!query) return []
    const entries = fileEntries(roots)
    const ranked = searchEntries(
      query,
      entries.map(e => ({ ...e, body: roots.get(e.entryKey)?.body, bodyKey: roots.get(e.entryKey) })),
      (ref, from) => {
        const target = linkIndex.get(roots.get(from.entryKey)?.vaultId ?? '')?.get(ref.toLowerCase())
        return target && roots.get(target)?.title
      },
    )
    // The occurrence is resolved here, not in the render body: a row that
    // cannot resolve one must never reach the virtualizer, or `count` promises
    // a row that nothing draws — the virtualizer still reserves its height and
    // the result is an invisible gap between real results. `fileOccurrenceMap`
    // is total over `roots`, so this drops nothing today; it is what keeps the
    // count and what is drawn incapable of disagreeing if that ever changes.
    return ranked.flatMap(({ entry, snippet }) => {
      const occ = occBySlug.get(entry.entryKey)
      if (!occ) return []
      return [{
        entry,
        occ,
        snippet,
        listedOn: (backlinks.get(entry.entryKey) ?? []).map(key => roots.get(key)?.title ?? key),
      }]
    })
  }, [roots, backlinks, occBySlug, query, linkIndex])

  useEffect(() => { onResultsChange?.(results) }, [results, onResultsChange])

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's useVirtualizer() returns functions the compiler can't memoize safely; it correctly skips optimizing this component instead.
  const virtualizer = useVirtualizer({
    count: results.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    getItemKey: i => results[i]!.entry.entryKey,  // count === results.length
    overscan: 8,
  })

  if (!results.length) return null

  return (
    // The padding sits on a wrapper, never on the positioned spacer below: the
    // rows are absolutely positioned, so their containing block is the spacer's
    // *padding* box — `left: 0; width: 100%` would resolve against the padded
    // width and cancel the inset entirely, leaving the cards flush against the
    // overlay (and, on mobile, the screen) edge. px-3.5 matches AgendaRow's
    // mx-3.5, so results sit on the same screen edge as every other list.
    <VirtualRows
      className="px-3.5 pt-2"
      virtualizer={virtualizer}
      rows={results}
      rowStyle={(_, vi) => ({ '--stagger': `${vi.index * 0.025}s`, paddingBottom: 6 }) as React.CSSProperties}
      renderRow={({ entry, occ, listedOn, snippet }) => {
        const highlighted = highlightedEntryKey === entry.entryKey
        return (
          <div className={cn('rounded-xl bg-card [--row-bg:var(--card)]', highlighted && 'ring-2 ring-ring')}>
            <OccurrenceCard
              occ={occ}
              option={{ id: `search-option-${entry.entryKey}`, selected: highlighted }}
              leadingIcon="kind"
              showTime="badge"
              showDate
              plain
              listedOn={listedOn}
              onOpen={() => onOpen(occ)}
              onToggleDone={() => {}}
              trailing={highlighted && <EnterHint />}
            />
            {snippet && (
              // A mouse or touch target only: the card's button is the one tab stop and names the entry.
              <SurfaceButton
                tabIndex={-1}
                aria-hidden
                className="line-clamp-2 block w-full pl-10 pr-2 pb-2 text-left text-sm text-muted-foreground"
                onClick={() => onOpen(occ)}
              >
                {highlightParts(query, snippet).map((part, i) =>
                  // eslint-disable-next-line @eslint-react/no-array-index-key -- static text runs, position is identity
                  i % 2 ? <mark key={i} className="rounded-sm bg-primary-tint text-foreground">{part}</mark> : part)}
              </SurfaceButton>
            )}
          </div>
        )
      }}
    />
  )
}
