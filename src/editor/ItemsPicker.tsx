import { Plus, CircleCheck } from 'lucide-react'
import type { Roots } from '@/types'
import { fileEntries } from '@/fileOccurrence'
import { rankByQuery } from '@/lib/matching'
import { cn } from '@/lib/cn'
import { CommandGroup } from '@/components/ui/command'
import { CommandItem } from '@/components/primitives/command-item'
import { InlinePicker, NoSuggestions } from '@/pickers'

interface Props {
  /** No sheet around it: the button lines up with the text above. */
  bare?:        boolean
  roots:        Roots
  vaultId:      string | null
  /** Bare slugs already linked from this entry — never offered again. */
  linkedSlugs:  Set<string>
  /** Done rows that can be reopened, keyed by the row's identity. */
  doneItems:    { key: string; label: string }[]
  onAddTask:    (text: string) => void
  onAddLink:    (fileSlug: string) => void
  onRedo:       (key: string) => void
}

/**
 * The "Add item…" affordance. InlinePicker owns the open/query state, so a
 * keystroke doesn't re-render the whole items section, and the vault-wide file
 * list is only built while open. Mutations that animate rows (`onRedo`)
 * call back into ItemsList, which owns the leaving-row state.
 */
export function ItemsPicker({ bare, roots, vaultId, linkedSlugs, doneItems, onAddTask, onAddLink, onRedo }: Props) {
  function suggestions(query: string, close: () => void) {
    const allFiles = fileEntries(roots, vaultId ?? undefined).filter(e => !linkedSlugs.has(e.fileSlug))
    const filtered = query ? rankByQuery(query, allFiles, e => e.title) : allFiles
    const q = query.toLowerCase()
    const doneRows = doneItems.filter(d => !q || d.label.toLowerCase().includes(q))
    const done = (fn: () => void) => { fn(); close() }

    return (
      <>
        {query.trim() && (
          <CommandItem value={`__task__${query}`} onSelect={() => done(() => onAddTask(query))}>
            <Plus className="size-3.25 opacity-60" />
            <span>Add <strong>"{query.trim()}"</strong></span>
          </CommandItem>
        )}
        {doneRows.length > 0 && (
          <CommandGroup heading="Done items">
            {doneRows.slice(0, 8).map(d => (
              <CommandItem key={d.key} value={`__redo__${d.key}`} onSelect={() => done(() => onRedo(d.key))}>
                <CircleCheck className="size-3.25 opacity-60" />
                <span className="truncate">{d.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {filtered.length > 0 && (
          <CommandGroup heading="Link an entry">
            {filtered.slice(0, 8).map(e => (
              <CommandItem key={e.fileSlug} value={e.fileSlug} onSelect={() => done(() => onAddLink(e.fileSlug))}>
                <span className="truncate">{e.title}</span>
                {e.tags[0] && (
                  <span className="ml-auto text-[0.8125rem] text-muted-foreground shrink-0">{e.tags[0]}</span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!query && filtered.length === 0 && doneRows.length === 0 && (
          <NoSuggestions>No files found</NoSuggestions>
        )}
      </>
    )
  }

  return (
    <div className="flex items-start">
      {/* The drag grip's width, likewise */}
      {!bare && <span className="w-6 shrink-0" aria-hidden="true" />}
      <InlinePicker
        className="flex-1"
        trigger={open => (
          <button
            type="button"
            // Bare, the plus sits 15px in, where the description's text starts.
            className={cn('flex w-full items-center gap-2.5 h-13.5 rounded-sm text-left text-primary-text transition-colors hover:bg-accent', bare ? 'px-3.25' : 'px-2')}
            onClick={open}
          >
            <span className="flex w-5.5 shrink-0 justify-center"><Plus size={18} /></span>
            <span className="text-base">Add item…</span>
          </button>
        )}
        placeholder="Add an item or link an entry…"
        title="Add item"
        inputClassName="rounded-lg"
        listClassName="w-64"
      >
        {suggestions}
      </InlinePicker>
      {/* The X button's width */}
      {!bare && <span className="w-5 shrink-0" aria-hidden="true" />}
    </div>
  )
}
