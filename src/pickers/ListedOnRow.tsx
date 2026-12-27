import { Plus } from 'lucide-react'
import type { Roots } from '@/types'
import type { EntryKey } from '@/fileIO'
import { fileEntries } from '@/fileOccurrence'
import { AddChip, TagChip } from '@/components'
import { CommandGroup } from '@/components/ui/command'
import { CommandItem } from '@/components/primitives/command-item'
import { InlinePicker, NoSuggestions } from './InlinePicker'
import { rankByQuery } from '@/lib/matching'
import { cn } from '@/lib/cn'
import { useStore } from '@/store'

interface Props {
  /** Entries whose `items:` list already points at this one. */
  linkedKeys:      EntryKey[]
  /** This entry, once it has an identity. Undefined for an untitled new draft. */
  entryKey:        EntryKey | undefined
  /** Which vault to offer candidates from — a wikilink never crosses a vault. */
  vaultId:         string | null
  roots:           Roots
  onOpenWikilink?: (ref: string) => void
  onAdd?:          (target: EntryKey) => void
  onRemove?:       (target: EntryKey) => void
  /**
   * Create a list by this name and add this entry to it. Omitted where there
   * is no vault to create a file in — the picker then just says no file
   * matched, as it always did.
   */
  onCreate?:       (title: string) => void
  /** Heading before the chips; `''` for none. Defaults to "Listed on". */
  label?:          string
  /**
   * The row picks lists without describing an entry (the vault's default
   * lists), so it offers the picker with no `entryKey` to exclude.
   */
  standalone?:     boolean
  className?:      string
  /** The picker closed, having picked or not. Its input had the focus, which is now the caller's to place. */
  onPickerClose?:  () => void
}

export default function ListedOnRow({ linkedKeys, entryKey, vaultId, roots, onOpenWikilink, onAdd, onRemove, onCreate, label, standalone, className, onPickerClose }: Props) {
  const canPick = !!entryKey || !!standalone
  const allFiles = fileEntries(roots, vaultId ?? undefined)
  const alreadyLinked = new Set(linkedKeys)
  const candidates = allFiles.filter(e => e.entryKey !== entryKey && !alreadyLinked.has(e.entryKey))
  const favorites = useStore(s => s.favorites)
  const folderName = useStore(s => s.vaults.find(v => v.id === vaultId)?.name)
  // Before typing: the entries that act as lists, favorites first. Any entry can
  // be a list, so once something is typed all of them are searched.
  const rank = (e: { entryKey: EntryKey }) => { const i = favorites.indexOf(e.entryKey); return i < 0 ? favorites.length : i }
  const usual = candidates
    .filter(e => e.items.length || favorites.includes(e.entryKey))
    .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))

  function suggestions(query: string, close: () => void) {
    const filtered = query.trim() ? rankByQuery(query, candidates, e => e.title) : usual
    const newListTitle = query.trim()
    // Nothing to offer creating when the vault already holds a file by that
    // name. Matched against every file, not just the candidates: one already
    // holding this entry is filtered out of the list, and offering to "create" it
    // again would put a second file by the same name in the vault.
    const canCreate = !!onCreate && !!newListTitle
      && !allFiles.some(e => e.title.toLowerCase() === newListTitle.toLowerCase())
    // cmdk highlights the first item, so this decides what Enter does. Matches go
    // first only on a literal hit: `rankByQuery` also matches scattered letters,
    // and Enter must not put the entry on an unrelated list.
    const matchesFirst = !!filtered[0]?.title.toLowerCase().includes(newListTitle.toLowerCase())

    function handleSelect(target: EntryKey) {
      if (!canPick) return
      onAdd?.(target)
      close()
    }

    function handleCreate() {
      if (!canPick || !canCreate) return
      onCreate(newListTitle)
      close()
    }

    const createItem = canCreate && (
      <CommandItem value={`__create__${newListTitle}`} onSelect={handleCreate}>
        <Plus className="size-3.25 opacity-60" />
        <span className="truncate">Create &quot;<strong>{newListTitle}</strong>&quot;</span>
      </CommandItem>
    )

    return (
      <>
        {!matchesFirst && createItem}
        {!canCreate && !filtered.length && <NoSuggestions>{query.trim()
          ? 'No lists found'
          : `No lists${folderName ? ` in ${folderName}` : ''} yet. Type a name to find an entry${onCreate ? ' or create a list' : ''}.`}</NoSuggestions>}
        {/* An empty group would leave the listbox without the options ARIA requires. */}
        {filtered.length > 0 && <CommandGroup>
          {filtered.slice(0, 8).map(e => (
            <CommandItem
              key={e.entryKey}
              value={e.entryKey}
              onSelect={() => handleSelect(e.entryKey)}
            >
              {e.title}
            </CommandItem>
          ))}
        </CommandGroup>}
        {matchesFirst && createItem}
      </>
    )
  }

  if (!linkedKeys.length && !canPick) return null

  return (
    <div className={cn('flex flex-wrap gap-1.5 items-center', className ?? 'mb-4')}>
      {(label ?? 'Lists') && (
        <span className="text-2xs text-muted-foreground font-medium tracking-[.05em] uppercase shrink-0">{label ?? 'Lists'}</span>
      )}
      {linkedKeys.map(key => {
        const meta = roots.get(key)
        const label = meta?.title || meta?.fileSlug || key
        return (
          <TagChip
            key={key}
            label={label}
            isTopic
            interactive
            // The navigate callback takes a wikilink *ref* — a bare slug, what a
            // file would actually contain — not the store's key.
            onNavigate={onOpenWikilink && meta ? () => onOpenWikilink(meta.fileSlug) : undefined}
            onRemove={onRemove ? () => onRemove(key) : undefined}
          />
        )
      })}
      {canPick && (
        <InlinePicker
          className="inline-block"
          trigger={open => <AddChip label="add to list" onClick={open} />}
          title="Add to list"
          placeholder={onCreate ? 'Find or create a list…' : 'Find a list…'}
          inputClassName="flex items-center rounded-md"
          listClassName="w-64"
          onClose={onPickerClose}
        >
          {suggestions}
        </InlinePicker>
      )}
    </div>
  )
}
