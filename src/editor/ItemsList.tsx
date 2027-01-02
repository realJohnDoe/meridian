import { useState, useDeferredValue, useRef, useLayoutEffect, useCallback, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { arrayMove } from '@dnd-kit/sortable'
import type { Occurrence, Roots } from '@/types'
import { parseItemEntry, itemKeys, serializeTaskEntry, dedupeTasks, type ItemEntry } from './items'
import { fileOccurrenceMap } from '@/fileOccurrence'
import { useStore } from '@/store'
import { resolveWikilink } from '@/wikilinks'
import { FlipList } from '@/components'
import { ItemRow, type RowAction } from './ItemRow'
import { isDimmed } from '@/calendar'
import { SortableRows, SortableRow } from './SortableRows'
import { Collapsible, CollapsibleTrigger } from '@/components/ui/collapsible'
import { CollapsibleBody } from '@/components/primitives/collapsible-body'
import { ItemsPicker } from './ItemsPicker'
import { reopenOcc } from '@/occurrenceActions'
import { useFileOccurrenceMap, useLeavingRows } from '@/hooks'
import { cn } from '@/lib/cn'

interface Props {
  items:           string[]
  onChange:        (items: string[]) => void
  roots:           Roots
  /** Which vault this entry's links resolve in — never crosses a vault boundary. */
  vaultId:         string | null
  onPromote:       (title: string, done: boolean) => string | null
  onOpenWikilink?: (ref: string) => void
  onToggleDone?:   (occ: Occurrence) => void
  recordUndo:      (action: () => void) => void
}

// `key` is the row's identity (see itemKeys), and what every mutation below
// finds the entry by: an index would go stale as soon as an earlier item left.
type ParsedEntry = ItemEntry & { key: string }
type Row = { entry: ParsedEntry; occ: Occurrence | undefined }

export default function ItemsList({ items: storedItems, onChange, roots, vaultId, onPromote, onOpenWikilink, onToggleDone, recordUndo }: Props) {
  const occBySlug = useFileOccurrenceMap()

  // Duplicates already in the file show once, and leave it with the next change
  // to the list — opening an entry writes nothing.
  const items = dedupeTasks(storedItems)
  const parsed = items.map(parseItemEntry)
  const keys = itemKeys(parsed)
  const entries: ParsedEntry[] = parsed.map((entry, idx) => ({ ...entry, key: keys[idx]! }))

  // Files already linked from this entry have no business appearing in "Link
  // file" again — a wikilink's stored ref is always the bare fileSlug (see
  // addLink), so it compares directly against FilePickerEntry.fileSlug.
  const linkedSlugs = new Set(entries.filter(e => e.kind === 'link').map(e => e.ref))

  // In file order, which is what dragging edits.
  const rows: Row[] = entries.map(entry => {
    if (entry.kind !== 'link') return { entry, occ: undefined }
    const target = vaultId ? resolveWikilink(entry.ref, roots, vaultId) : undefined
    return { entry, occ: target ? occBySlug.get(target) : undefined }
  })

  const addTask = (text: string) => {
    const t = text.trim()
    if (!t) return
    const existing = entries.find(e => e.kind === 'task' && e.text === t)
    if (!existing) commit([...itemsRef.current, serializeTaskEntry(t, false)])
    else if (existing.kind === 'task' && existing.done) runAction(existing.key, { type: 'toggle' })
  }

  // A file stores the BARE slug, never the key — the vault is implied by which
  // file the link lives in.
  const addLink = (fileSlug: string) => {
    const stored = `[[${fileSlug}]]`
    if (items.includes(stored)) return
    recordUndo(() => {
      onChange([...items, stored])
      // Linking a file whose representative occurrence is done/past runs the
      // same reopen procedure as picking it from the "Done items" group below
      // (redoItem) — the file just arrived via a different entry point.
      const target = vaultId ? resolveWikilink(fileSlug, roots, vaultId) : undefined
      const occ = target ? occBySlug.get(target) : undefined
      if (occ && isDimmed(occ)) reopenOcc(occ)
    })
  }

  const isDoneRow = ({ entry, occ }: Row) => {
    if (entry.kind === 'link') return !!occ && isDimmed(occ)
    return entry.done
  }

  const activeRows = rows.filter(r => !isDoneRow(r))
  const doneRows   = rows.filter(r => isDoneRow(r))

  // A row ticked done drops straight out of `activeRows` (and an un-ticked one
  // out of `doneRows`), so it has to be held back here to have anything left to
  // animate. Each list's `rows` has its held ones spliced back where they were,
  // each flagged `leaving`.
  const activeList = useLeavingRows(activeRows, row => row.entry.key)
  const doneList   = useLeavingRows(doneRows,   row => row.entry.key)
  const leave = (row: Row) => (isDoneRow(row) ? doneList : activeList).beginLeave(row)

  // The newest list, which may be ahead of the `items` prop: `commit` advances
  // it at once, so a second action landing before the first one's render still
  // builds on it instead of undoing it.
  const itemsRef = useRef(items)
  const commit = (next: string[]) => {
    itemsRef.current = dedupeTasks(next)
    onChange(itemsRef.current)
  }

  const runAction = (key: string, action: RowAction) => {
    const row = rows.find(r => r.entry.key === key)
    const current = itemsRef.current
    const parsedNow = current.map(parseItemEntry)
    const idx = itemKeys(parsedNow).indexOf(key)
    const entry = parsedNow[idx]
    if (!row || !entry) return
    const replace = (raw: string) => commit(current.map((it, i) => (i === idx ? raw : it)))

    if (action.type === 'remove') {
      // Animate out, exactly as ticking a row done does — a removal is the same
      // shape of change, so it reads the same way instead of snapping out.
      leave(row)
      commit(current.filter((_, i) => i !== idx))
    } else if (entry.kind === 'task') {
      if (action.type === 'toggle') {
        // Animate out of whichever section it's leaving; commit immediately (optimistic)
        leave(row)
        replace(serializeTaskEntry(entry.text, !entry.done))
      } else if (action.type === 'edit') {
        replace(serializeTaskEntry(action.text, entry.done))
      } else if (action.type === 'promote') {
        const fileSlug = onPromote(action.text, entry.done)
        if (fileSlug) replace(`[[${fileSlug}]]`)
      }
    } else if (row.occ) {
      const { occ } = row
      if (action.type === 'open') {
        onOpenWikilink?.(occ.metadata.fileSlug)
      } else if (action.type === 'toggle') {
        onToggleDone?.(occ)
        // A wikilink row represents a *file*, not one occurrence — for
        // a recurring series, checking off today's occurrence doesn't
        // empty the row, it re-resolves to the series' next open one
        // (see fileOccurrenceMap's resolveOneKey). Animating an exit
        // in that case would fade a stale copy over a row that's
        // still there, just showing a different date. Only animate
        // when the file's representative occurrence actually changed
        // section — read post-toggle via the store directly, since the
        // occBySlug this render closed over is the pre-toggle value.
        const fresh = fileOccurrenceMap(useStore.getState().entries, roots).get(occ.entryKey)
        if (!fresh || isDimmed(fresh) !== isDoneRow(row)) leave(row)
      }
    }
  }

  // The rows get one callback that never changes identity, so a tick leaves the
  // props of the rows it didn't touch equal (see ItemRow). It reaches the
  // latest render's `runAction` through a ref, so it can't act on an old list.
  const runActionRef = useRef(runAction)
  useLayoutEffect(() => { itemsRef.current = items; runActionRef.current = runAction })
  const onAction = useCallback((key: string, action: RowAction) => runActionRef.current(key, action), [])

  // Moves the line in the file to where the line it was dropped on is.
  const moveRow = (key: string, overKey: string) => {
    const current = itemsRef.current
    const keysNow = itemKeys(current.map(parseItemEntry))
    const from = keysNow.indexOf(key)
    const to = keysNow.indexOf(overKey)
    if (from < 0 || to < 0) return
    commit(arrayMove(current, from, to))
  }
  const [dragging, setDragging] = useState(false)

  const redoItem = ({ entry, occ }: Row) => {
    if (entry.kind === 'task') runAction(entry.key, { type: 'toggle' })
    else if (occ) recordUndo(() => reopenOcc(occ))
  }

  function renderSection({ rows, endLeave, anyLeaving }: typeof activeList, sortable = false) {
    return (
      // Suspended across a drag and its drop too: dnd-kit has already moved the rows.
      <FlipList items={rows} itemAttr="data-item-key" suspended={anyLeaving || dragging}>
        <div className="flex flex-col">
          {rows.map(({ item: { entry, occ }, key, leaving }) => {
            const row = (
            <ItemRow
              key={key}
              rowKey={key}
              kind={entry.kind}
              text={entry.kind === 'task' ? entry.text : entry.ref}
              done={entry.kind === 'task' && entry.done}
              occ={occ}
              leaving={leaving}
              onAction={onAction}
              onLeft={endLeave}
            />
            )
            return sortable ? <SortableRow key={key} id={key}>{row}</SortableRow> : row
          })}
        </div>
      </FlipList>
    )
  }

  // A row still animating out counts, so the sheet outlives the last removal.
  const empty = activeList.rows.length === 0 && doneList.rows.length === 0

  return (
    <div className="mt-6">
      {!empty && <div className="text-sm font-semibold text-muted-foreground mb-2.5">In this list</div>}
      {/* One sheet of plain lines, as the agenda and the undated lists draw them.
          Only classes change with `empty`, so adding the first item doesn't
          remount the picker and drop the focus. */}
      <div className={cn('flex flex-col', !empty && 'rounded-[1.25rem] bg-day-sheet px-1 py-2 [--row-bg:var(--day-sheet)]')}>
        {/* A leaving row squeezes shut in flow (CollapseRow), which is what
            shrinks the section — no height is measured or pinned. The FlipList
            only glides rows that *move*, and stands down while a collapse is
            running so the two never animate the same rows at once. */}
        <SortableRows
          ids={activeRows.map(r => r.entry.key)}
          onMove={moveRow}
          onActive={setDragging}
        >
          {renderSection(activeList, true)}
        </SortableRows>

        <ItemsPicker
          bare={empty}
          roots={roots}
          vaultId={vaultId}
          linkedSlugs={linkedSlugs}
          doneItems={doneRows.map(({ entry, occ }) => ({
            key: entry.key,
            label: entry.kind === 'task' ? entry.text : (occ?.metadata.title ?? entry.ref),
          }))}
          onAddTask={addTask}
          onAddLink={addLink}
          onRedo={key => { const row = doneRows.find(r => r.entry.key === key); if (row) redoItem(row) }}
        />

        {doneList.rows.length > 0 && (
          <DoneSection count={doneRows.length}>{renderSection(doneList)}</DoneSection>
        )}
      </div>
    </div>
  )
}

/**
 * The collapsible "Done · n" section. Its own component so a click re-renders
 * only the trigger: the chevron follows `open` at once, and the rows mount from
 * the deferred copy in an interruptible render after the chevron has painted.
 */
function DoneSection({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const rowsOpen = useDeferredValue(open)
  return (
    <Collapsible open={rowsOpen} onOpenChange={() => setOpen(o => !o)}>
      <CollapsibleTrigger data-open={open} className="flex items-center gap-1 mt-1 px-2 min-h-11 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors [&[data-open=true]>svg]:rotate-180">
        <ChevronDown size={12} className="transition-transform duration-200" />
        Done · {count}
      </CollapsibleTrigger>
      <CollapsibleBody className="pt-1.5">{children}</CollapsibleBody>
    </Collapsible>
  )
}
