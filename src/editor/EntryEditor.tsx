import { useEffect, useId, useRef, useState } from 'react'
import type { EditorView } from '@codemirror/view'
import { Calendar, Clock, Timer, Flag, Repeat, CheckSquare, CalendarDays, FileText, Archive, ArchiveRestore } from 'lucide-react'
import type { Occurrence, StoreItem, Roots, EditScope } from '@/types'
import type { SeriesContext } from '@/model'
import { PRIORITY_LABELS } from '@/occView'
import DialogStack from './DialogStack'
import MoveVaultDialog from './dialogs/MoveVaultDialog'
import type { PendingMove } from './dialogs/MoveVaultDialog'
import type { DialogHandlers } from './useEntryDialogs'
import { badgeVariants } from '@/components/primitives/badge'
import { PRIORITY_CLASS } from '@/components/primitives/occurrence-variants'
import { Button } from '@/components/primitives/button'
import { Notice } from '@/components/primitives/notice'
import { ToggleGroup, ToggleGroupItem } from '@/components/primitives/toggle-group'
import { segmentedGroupVariants, segmentedItemVariants } from './segmentedGroup'
import { Checkbox } from '@/components/primitives/checkbox'
import { Select, SelectValue } from '@/components/ui/select'
import { SelectContent, SelectItem, SelectTrigger } from '@/components/primitives/select'
import { CardContent } from '@/components/ui/card'
import { Card } from '@/components/primitives/card'
import { ListedOnRow } from '@/pickers'
import FileSourceDialog from './FileSourceDialog'
import ItemsList from './ItemsList'
import { setEntryRetention } from './save'
import PeopleRows from './PeopleRows'
import EntryBody from './EntryBody'
import { cn } from '@/lib/cn'
import { itemTypeOf, type EntryState, type ItemType } from './state'
import type { LucideIcon } from 'lucide-react'
import { formatDurationChip, fmtDuration, fmtShort } from '@/format'
import { fmtT, parseDateString, formatRepeatChip, weekStartsOn } from '@/model'
import { useStore } from '@/store'
import { keySlug, type EntryKey } from '@/fileIO'
import type { PendingLinks } from './usePendingLinks'
import { useAllParticipants } from '@/hooks'
import { VaultChip } from '@/components'
import { Link } from '@tanstack/react-router'

function PropChip({ icon: Icon, label, value, pressed, onClick, className }: {
  icon: LucideIcon
  label: string
  value?: string
  pressed: boolean
  onClick: () => void
  className?: string
}) {
  return (
    <button type="button" className={cn(badgeVariants({ variant: 'chip' }), className)} aria-pressed={pressed} onClick={onClick}>
      <Icon size={17} />{label}
      {value && <span className="font-bold tabular-nums">{value}</span>}
    </button>
  )
}


// Colors only the segment's icon, not its fill/text — unlike PRIORITY_CLASS's
// bg-{color}-tint (occurrence-variants.ts), this reads well as-is: the
// "on" segment is already shown by segmentedItemVariants' raised
// bg-background pill, so the icon alone is enough of a color cue here.
const ITEM_TYPES: ItemType[] = ['task', 'event', 'note']

const TYPE_CHIP_ACTIVE_CLS: Record<string, string> = {
  task:  'data-[state=on]:[&>svg]:text-task',
  event: 'data-[state=on]:[&>svg]:text-event',
  note:  'data-[state=on]:[&>svg]:text-note',
}

// The sliding pill in the type's own hue; event's is the accent.
const TYPE_PILL_CLS: Record<ItemType, string> = {
  task:  'border-mark-task bg-task-selected',
  event: 'border-mark-event bg-state-selected',
  note:  'border-mark-note bg-note-selected',
}

/**
 * What the editor needs from its controller. `useEntryEditor`'s return value
 * satisfies this structurally, so a route hands its `hooks` straight through as
 * one prop — no per-field forwarding layer in between.
 *
 * Declared as its own interface rather than `ReturnType<typeof useEntryEditor>`
 * so `debug/NodeInheritanceDebugger` can drive the same component from a
 * hand-built object: it edits a scratch snapshot, never the vault, so it has no
 * autosave and no backlink toggling — the debugger supplies no-ops for those.
 * `handleOpenWikilink` is the one field the debugger genuinely lacks (it has
 * nowhere to navigate to), so it stays nullable rather than a no-op.
 */
export interface EntryEditorHooks {
  entry: EntryState
  /** How this occurrence sits in its series — derived in model/, see seriesContext. */
  series: SeriesContext
  /** The vault this entry lives in (or would, for a new one). Scopes links and the file picker. */
  vaultId: string | null
  /**
   * What the vault chip does when a vault is picked: retarget a brand-new entry
   * before its first save, or — once the file exists — stage a move for
   * confirmation. Null when neither applies (a sandbox or subscription entry,
   * which may not move at all).
   */
  onVaultChange: ((vaultId: string) => void) | null
  /** A move the user picked but hasn't confirmed. Rendered by `MoveVaultDialog`. */
  pendingMove: PendingMove | null
  onMoveConfirm: () => void
  onMoveCancel: () => void
  pendingLinks: PendingLinks
  /**
   * Create a list by name from the "listed on" picker and put this entry on
   * it. Null where creating a real vault file is out of scope — the debug
   * page edits a scratch snapshot, so its picker offers no "Create" row (same
   * reasoning as `handleOpenWikilink`).
   */
  handleCreateList: ((title: string) => void) | null
  dialogHandlers: DialogHandlers
  setEntry: (updater: (prev: EntryState) => EntryState) => void
  handleSave: (body: string) => void
  handleOpenDlg: (id: string) => void
  handleOpenRepeatDlg: (onDismiss?: () => void) => void
  handlePromoteTask: (title: string, done: boolean) => string | null
  scheduleAutoSave: (body: string) => void
  saveMeta: (next: EntryState) => void
  handleScopeChange: (scope: EditScope) => void
  handleTypeChange: (t: ItemType) => void
  handleDoneToggle: () => void
  /** Clears `archived` on this entry — the archived banner's Unarchive button. */
  handleUnarchive: () => void
  /** Null when the caller has nowhere to navigate a wikilink to (the debug page's scratch entry isn't part of a real vault). */
  handleOpenWikilink: ((ref: string) => void) | null
  handleToggleDoneBacklink: (occ: Occurrence) => void
  /** The key a brand-new entry's first save landed on — `entry.item` stays null for those. */
  createdKey: EntryKey | null
  /** The latest change is stored on this device. Says nothing about syncing. */
  saved: boolean
  titleMissing: boolean
  focusTitleTick: number
}

interface Props {
  hooks: EntryEditorHooks
  items: StoreItem[]
  roots: Roots
}

function autoResize(el: HTMLTextAreaElement) {
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 'px'
}

export default function EntryEditor({ hooks, items, roots }: Props) {
  const {
    entry, series, vaultId, onVaultChange, pendingMove, onMoveConfirm, onMoveCancel,
    pendingLinks, handleCreateList, dialogHandlers,
    setEntry, handleSave, handleOpenDlg, handleOpenRepeatDlg, handlePromoteTask,
    scheduleAutoSave, saveMeta, handleScopeChange, handleTypeChange, handleDoneToggle,
    handleUnarchive, handleOpenWikilink, handleToggleDoneBacklink, titleMissing, focusTitleTick,
    createdKey, saved,
  } = hooks
  // ListedOnRow/EntryBody/ItemsList props are `?:`, not `| null` — coalesce once here.
  const openWikilink = handleOpenWikilink ?? undefined
  const hour12             = useStore(s => s.localePrefs.hour12)
  const localePrefs        = useStore(s => s.localePrefs)
  const backlinks          = useStore(s => s.backlinks)
  // Per vault, and named: with several vaults registered, "changes aren't
  // saved" has to say *which* vault it is talking about. Retires the hardcoded
  // "Tutorial vault" string — the Tutorial vault is simply the read-only vault
  // most people meet first.
  const vaultName          = useStore(s => s.vaults.find(v => v.id === vaultId)?.name)
  const readOnlyVault      = useStore(s =>
    s.vaults.find(v => v.id === vaultId && (s.syncByVault.get(v.id)?.readOnly ?? false)))
  const onDevice           = useStore(s => s.vaults.some(v => v.id === vaultId && v.kind === 'device'))
  const titleRef  = useRef<HTMLTextAreaElement>(null)
  const titleHintId = useId()
  const viewRef   = useRef<EditorView | null>(null)
  const [showFile, setShowFile] = useState(false)

  useEffect(() => {
    if (titleRef.current) autoResize(titleRef.current)
  }, [entry.title])

  useEffect(() => {
    if (focusTitleTick) titleRef.current?.focus()
  }, [focusTitleTick])

  function changeScope(scope: EditScope) {
    setEntry(prev => ({ ...prev, editScope: scope }))
    handleScopeChange(scope)
  }

  const allParticipants = useAllParticipants(items, vaultId)

  const { item, title, body, scheduled, duration, tracked, repeat, done, items: listItems, participants, meanwhile, priority, editScope } = entry

  // A blank new draft opens ready to type; existing or title-prefilled entries don't steal focus.
  // Held in a mount ref rather than an exhaustive-deps suppression, which makes
  // the React Compiler skip the whole component.
  const blankOnMountRef = useRef(!item && !title)
  useEffect(() => {
    if (blankOnMountRef.current) titleRef.current?.focus()
  }, [])

  const { effectiveKey, pendingKeys, handleAdd, handleRemove } = pendingLinks

  // `pendingKeys` is optimistic state for a pick not yet reflected in the store's
  // `backlinks` index — once the write lands, the same key shows up in both and
  // must not be listed twice.
  const knownLinks = effectiveKey ? backlinks.get(effectiveKey) ?? [] : []
  const linkedKeys = [...new Set([...knownLinks, ...pendingKeys])]

  const { isRecurring, isScheduled, isAfterCompletion } = series
  const hasSched = !!item?.date

  const fileKey = item?.entryKey ?? createdKey
  const hasDate = !!scheduled
  const hasTime = !!(scheduled?.time)
  const isSingleScope = editScope === 'single'
  const itemType = itemTypeOf(entry)
  const isNote = itemType === 'note'

  const showDateChip = !isNote
  // A duration means something without a date too, so one that's set stays editable on a note.
  const showDurationChip = showDateChip || !!duration
  // In `single` scope on a recurring entry `repeat` is null on purpose, so the
  // chip shows the series' rule instead; tapping it switches to `all` first.
  const showSeriesRepeat = isSingleScope && isRecurring && !!series.seriesRepeat
  const showRepeat = !isNote && (hasDate || tracked) && (!isSingleScope || !isRecurring || showSeriesRepeat)
  const repeatChipValue = showSeriesRepeat ? series.seriesRepeat : repeat
  const bodyKey = item ? `${item.entryKey || 'item'}-${item.date || ''}-${editScope}` : 'new'

  const showScopeRow = isRecurring || hasSched

  // Archived state lives on the file root, not the occurrence — reading it
  // this way (rather than occ.metadata.archived) is what keeps this correct
  // even for a generated occurrence with no override of its own, and while
  // `effectiveKey` is still undefined for a brand-new, never-saved entry
  // (which can't be archived yet either).
  const archived = !!(effectiveKey && roots.get(effectiveKey)?.archived)

  // "When finished" is file-level, so it sits below the items rather than in
  // the occurrence card. Offered only for a saved entry, and only where it can
  // matter: auto-archive is on, or the entry is already set to Keep.
  const retentionDays = useStore(s => s.vaults.find(v => v.id === vaultId)?.retentionDays) ?? 0
  const savedRoot = effectiveKey ? roots.get(effectiveKey) : undefined
  const keep = savedRoot?.retention === 'keep'
  const showRetention = !!savedRoot && (retentionDays > 0 || keep)
  const retentionLabelId = useId()
  const archiveLabel = retentionDays > 0 ? `Archive after ${retentionDays} ${retentionDays === 1 ? 'day' : 'days'}` : 'Archive'

  return (
    <section className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 overflow-y-auto [-webkit-overflow-scrolling:touch]"><div className="px-3.5 pt-4.5 pb-30 lg:max-w-3xl lg:mx-auto">

        {archived && (
          <Notice
            tone="warning"
            icon={Archive}
            className="mb-3"
            action={
              <Button variant="ghost" size="sm" className="gap-1.5" onClick={handleUnarchive}>
                <ArchiveRestore className="size-3.5 stroke-[1.7]" />
                Unarchive
              </Button>
            }
          >
            Archived — hidden from the calendar and search.
            {vaultId && vaultName && (
              <> Find it under Settings →{' '}
                <Link to="/settings/vault/$vaultId" params={{ vaultId }} className="underline">
                  {vaultName}
                </Link>
              </>
            )}
          </Notice>
        )}

        {readOnlyVault && (
          <Notice tone="info" className="mb-3">
            {readOnlyVault.name} is a sandbox — your changes last until you reload.
          </Notice>
        )}

        {onDevice && (
          <Notice
            tone="info"
            className="mb-3"
            action={<Link to="/settings/vault/new" className="text-primary-text hover:underline">Connect a folder</Link>}
          >
            Only in this browser. Clearing its data deletes this.
          </Notice>
        )}

        {!vaultId && !item && (
          <Notice
            tone="info"
            className="mb-3"
            action={<Link to="/settings/vault/new" className="text-primary-text hover:underline">Add a folder</Link>}
          >
            No folder to save to yet.
          </Notice>
        )}

        {/* ── FILE-LEVEL: title + slug ── */}
        <div className="flex items-start gap-2.5 mb-3">
          {tracked && (
            <Checkbox
              aria-label={`Mark ${title || 'task'} done`}
              checked={done}
              onCheckedChange={() => handleDoneToggle()}
              className="mt-1 size-7 border-[2.5px]"
            />
          )}
          <div className="flex-1 min-w-0">
            <textarea
              ref={titleRef}
              className={cn(
                'w-full font-heading text-[1.75rem] font-semibold text-foreground bg-transparent border-none outline-none leading-tight resize-none',
                titleMissing ? 'placeholder:text-destructive-text' : 'placeholder:text-muted-foreground',
              )}
              placeholder="Title"
              aria-label="Title"
              aria-invalid={titleMissing}
              aria-describedby={titleMissing ? titleHintId : undefined}
              rows={1}
              value={title}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  viewRef.current?.focus()
                }
              }}
              onChange={e => {
                setEntry(prev => ({ ...prev, title: e.target.value.replace(/\r?\n/g, ' ') }))
                autoResize(e.target)
                if (editScope !== 'add') scheduleAutoSave(viewRef.current?.state.doc.toString().trimEnd() ?? '')
              }}
            />
            {titleMissing && <p id={titleHintId} className="text-[0.8125rem] text-destructive-text">Add a title to save changes</p>}
            <div className="flex items-center gap-2.5 mt-1 min-w-0">
              {/* On a brand-new entry this is a picker over where the file will
                  be created. On an existing one it is the move control — same
                  chip, but picking a vault opens the confirm dialog below
                  rather than silently re-targeting. */}
              <VaultChip vaultId={vaultId} onChange={onVaultChange} />
              {fileKey && (
                <button
                  type="button"
                  aria-label={`Show file ${keySlug(fileKey)}.md`}
                  className="-my-3.5 py-3.5 min-w-0 font-mono text-[0.8125rem] text-muted-foreground truncate hover:text-foreground hover:underline"
                  onClick={() => { setShowFile(true) }}
                >{keySlug(fileKey)}.md</button>
              )}
              {/* Always mounted: a live region has to exist before its text changes to be announced. */}
              <span role="status" className="text-[0.8125rem] text-muted-foreground shrink-0">{saved && 'Saved'}</span>
            </div>
          </div>
        </div>

        {/* ── FILE-LEVEL: listed-on reverse chips ── */}
        <ListedOnRow
          linkedKeys={linkedKeys}
          entryKey={effectiveKey}
          vaultId={vaultId}
          roots={roots}
          onOpenWikilink={openWikilink}
          onAdd={handleAdd}
          onRemove={handleRemove}
          onCreate={handleCreateList ?? undefined}
        />

        {/* ── OCCURRENCE-LEVEL: scope caption → type → metadata → participants ── */}
        <Card className="mt-4.5 overflow-hidden rounded-xl border-input bg-card shadow-none">
          <CardContent className="px-3.5 pt-3 pb-3.5 bg-card">
            {showScopeRow && (
              <Select value={editScope} onValueChange={v => changeScope(v as EditScope)}>
                <SelectTrigger
                  aria-label="What to edit"
                  className={cn(
                    'w-fit gap-1 !h-11 -mt-3.5 -mb-0.5 px-0 text-[0.9375rem] font-medium text-muted-foreground',
                    'border-0 shadow-none bg-transparent rounded-none',
                    'hover:text-foreground focus:ring-0 focus-visible:ring-1 focus-visible:ring-ring focus-visible:rounded-sm',
                    '[&>svg]:ml-1 [&>svg]:shrink-0 [&>svg]:size-3 [&>svg]:opacity-70',
                  )}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="add">Add another date</SelectItem>
                  <SelectItem value="single">{isRecurring ? 'Edit this occurrence' : 'Edit this entry'}</SelectItem>
                  {isScheduled && <SelectItem value="future">Edit this and all following occurrences</SelectItem>}
                  {(isScheduled || isAfterCompletion) && <SelectItem value="all">Edit repeat pattern</SelectItem>}
                </SelectContent>
              </Select>
            )}
            <ToggleGroup
              type="single"
              value={itemType}
              onValueChange={(v) => { if (v) handleTypeChange(v as ItemType) }}
              // Equal columns, so the sliding pill below is plain CSS arithmetic.
              className={cn(segmentedGroupVariants(), 'relative grid grid-flow-col auto-cols-fr mb-3.5')}
            >
              <span
                aria-hidden
                className={cn('absolute inset-y-0 left-0 w-1/3 rounded-lg border-[1.5px] transition-[transform,background-color,border-color] duration-200 ease-out motion-reduce:transition-none', TYPE_PILL_CLS[itemType])}
                style={{ transform: `translateX(${ITEM_TYPES.indexOf(itemType) * 100}%)` }}
              />
              {ITEM_TYPES.map(t => (
                <ToggleGroupItem
                  key={t}
                  value={t}
                  // `relative` paints the label above the pill, which replaces the item's own "on" fill.
                  className={cn(segmentedItemVariants(), 'relative justify-center capitalize data-[state=on]:bg-transparent data-[state=on]:border-transparent', TYPE_CHIP_ACTIVE_CLS[t])}
                >
                  {t === 'task' && <CheckSquare />}
                  {t === 'event' && <CalendarDays />}
                  {t === 'note' && <FileText />}
                  {t}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            {(showDurationChip || tracked || showRepeat) && (
              <div className="flex gap-2 flex-wrap mb-3.5">
                {showDateChip && (
                  <PropChip icon={Calendar} label="Date" pressed={!!scheduled} onClick={() => handleOpenDlg('dlgSched')}
                    value={scheduled ? (fmtShort(parseDateString(scheduled.date) ?? new Date(scheduled.date))) : undefined} />
                )}
                {showDateChip && hasDate && (
                  <PropChip icon={Clock} label="Time" pressed={hasTime} onClick={() => handleOpenDlg('dlgTime')}
                    value={hasTime ? (fmtT(scheduled.time, hour12) ?? undefined) : undefined} />
                )}
                {showDurationChip && (
                  <PropChip icon={Timer} label="Duration" pressed={!!duration} onClick={() => handleOpenDlg('dlgDur')}
                    value={duration ? (scheduled ? formatDurationChip(duration, scheduled, hour12) : fmtDuration(duration)) : undefined} />
                )}
                {tracked && (
                  <PropChip icon={Flag} label="Priority" pressed={!!priority} onClick={() => handleOpenDlg('dlgPriority')}
                    value={priority ? PRIORITY_LABELS[priority] : undefined}
                    className={priority ? PRIORITY_CLASS[priority] : undefined} />
                )}
                {showRepeat && (
                  <PropChip icon={Repeat} label="Repeat" pressed={!!repeatChipValue}
                    onClick={() => {
                      if (showSeriesRepeat) changeScope('all')
                      // The dialog needs the series scope; backing out of it undoes that.
                      handleOpenRepeatDlg(showSeriesRepeat ? () => changeScope('single') : undefined)
                    }}
                    value={repeatChipValue ? formatRepeatChip(repeatChipValue, weekStartsOn(localePrefs)) : undefined} />
                )}
              </div>
            )}

            <PeopleRows
              title={title.trim() || `This ${itemType}`}
              participants={participants}
              meanwhile={meanwhile}
              allParticipants={allParticipants}
              canAddGroup={!!scheduled}
              onChange={patch => {
                const next = { ...entry, ...patch }
                setEntry(() => next)
                saveMeta(next)
              }}
              onTitleChange={groups => {
                setEntry(prev => ({ ...prev, meanwhile: groups }))
                if (editScope !== 'add') scheduleAutoSave(viewRef.current?.state.doc.toString().trimEnd() ?? '')
              }}
            />

            {editScope === 'add' && (
              <div className="mt-3.5 flex justify-end">
                <Button variant="default" size="sm" onClick={() => handleSave(viewRef.current?.state.doc.toString().trimEnd() ?? '')}>
                  Save occurrence
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <EntryBody key={bodyKey} body={body} viewRef={viewRef} roots={roots} vaultId={vaultId} items={items} onOpenWikilink={openWikilink} onChange={editScope !== 'add' ? scheduleAutoSave : undefined} />

        <ItemsList
          items={listItems}
          onChange={its => {
            const next = { ...entry, items: its }
            setEntry(() => next)
            saveMeta(next)
          }}
          roots={roots}
          currentKey={effectiveKey ?? null}
          vaultId={vaultId}
          onPromote={handlePromoteTask}
          onOpenWikilink={openWikilink}
          onToggleDone={handleToggleDoneBacklink}
        />

        {showRetention && effectiveKey && (
          <div className="mt-4 flex items-center justify-between gap-3">
            <span id={retentionLabelId} className="text-sm text-muted-foreground">When finished</span>
            <Select value={keep ? 'keep' : 'archive'} onValueChange={v => setEntryRetention(effectiveKey, v === 'keep')}>
              <SelectTrigger aria-labelledby={retentionLabelId} className="!h-11 w-auto min-w-0 gap-1.5">
                <SelectValue>{keep ? 'Keep' : archiveLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="archive">{archiveLabel}</SelectItem>
                <SelectItem value="keep">
                  Keep <span className="text-xs text-muted-foreground">Never archived automatically</span>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

      </div></div>

      {/* The dialogs the property chips above open — same controller, so they
          live with the chips rather than behind another wrapper component. */}
      <DialogStack entry={entry} handlers={dialogHandlers} />
      {fileKey && showFile && <FileSourceDialog fileKey={fileKey} vaultId={vaultId} open onOpenChange={setShowFile} />}

      {/* The vault chip's own dialog. Outside DialogStack, which is the
          entry-fields stack: a move edits no field, it relocates the file. */}
      <MoveVaultDialog
        move={pendingMove ?? null}
        onConfirm={() => onMoveConfirm()}
        onClose={() => onMoveCancel()}
      />
    </section>
  )
}
