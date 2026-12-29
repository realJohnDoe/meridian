import type { Roots } from '@/types'
import type { EntryKey } from '@/fileIO'
import { isArchived } from '@/occView'
import { archivedFate } from '@/model'

export interface ArchivedEntry {
  key:   EntryKey
  title: string
  /** The day auto-delete removes it, `'kept'`, or null when it never will — see `archivedFate`. */
  fate:  ReturnType<typeof archivedFate>
}

/**
 * Every archived entry in `vaultId`: those with a deletion day first, soonest
 * first, then the rest by title.
 *
 * The vault's own "Archived" settings row (plans/archived-entries.md PR 3) is
 * the one escape hatch for an archived entry nothing links to — hidden from
 * the calendar and search alike, per `useCalendarFilter`/`fileEntries` — so
 * this has to be complete over `roots`, not derived from anything already
 * filtered.
 */
export function archivedEntriesFor(roots: Roots, vaultId: string, deleteAfterDays?: number): ArchivedEntry[] {
  const entries: ArchivedEntry[] = []
  for (const [key, meta] of roots) {
    if (meta.vaultId !== vaultId || !isArchived(meta)) continue
    entries.push({ key, title: meta.title || meta.fileSlug, fate: archivedFate(meta, deleteAfterDays) })
  }
  const day = ({ fate }: ArchivedEntry) => fate instanceof Date ? fate.getTime() : Number.MAX_VALUE
  return entries.sort((a, b) => day(a) - day(b) || a.title.localeCompare(b.title))
}
