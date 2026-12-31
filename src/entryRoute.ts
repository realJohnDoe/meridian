// A root leaf, not `routes/` — these three functions build TanStack Router
// Link/navigate descriptors from domain values (an `EntryKey`, an
// `Occurrence`), but touch no React and no live router state, so nothing
// about them needs to sit beside the route *components*. `editor/`,
// `hooks/useOpenEntry.ts`, and `components/` (`SearchBar.tsx`, `Sidebar.tsx`)
// all need them, and `routes/` itself imports all three of those to compose
// its pages — so when this lived at `routes/-entryRoute.ts`, every one of
// those three modules importing it created a cycle back through `routes/`.
// See plans/import-cycles.md for the audit that found it.
import type { Occurrence, EditScope } from '@/types'
import { parseEntryKey } from '@/fileIO'
import type { EntryKey } from '@/fileIO'

/** What a new entry starts as, beyond its vault's defaults (see `newEntryFields`). */
export interface RouteSeed {
  /** null is "no date", which the editor must not fill in with today; absent means today. */
  date?:     string | null
  time?:     string
  duration?: string
  itemType?: 'task' | 'event' | 'note'
  /** Which vault to create in, overriding `defaultVaultId`. */
  vault?:    string
  /** The lists it goes on, replacing the vault's default lists. */
  lists?:    EntryKey[]
}

/**
 * In-app links that name a title ask for the file to be created on open (a
 * wikilink to a missing note, "Add <query>"). The request rides in history
 * state, which another site can't set; a bare `/entry/new?title=…` URL only
 * prefills the draft.
 */
export function newEntryRoute(title?: string, seed?: RouteSeed) {
  return {
    to: '/entry/new' as const,
    // `@tanstack/history` isn't a direct dependency, so HistoryState can't be augmented.
    ...(title ? { state: { createOnOpen: true } as Record<string, unknown> } : {}),
    search: {
      title: title ?? undefined,
      date: seed?.date,
      time: seed?.time ?? undefined,
      duration: seed?.duration ?? undefined,
      itemType: seed?.itemType ?? undefined,
      vault: seed?.vault ?? undefined,
      lists: seed?.lists,
    },
  }
}

// The URL carries the two halves of an EntryKey separately — `/entry/<vault>/<slug>` —
// rather than the composite string: the separator is not path-safe, and the two
// segments read as what they are. `parseEntryKey` is the only place the split
// happens, here as everywhere else.

export function entryRoute(occ: Occurrence, scope?: EditScope) {
  const { vaultId, fileSlug } = parseEntryKey(occ.entryKey)
  return {
    to: '/entry/$vault/$slug' as const,
    params: { vault: vaultId, slug: fileSlug },
    // `id` disambiguates two occurrences of the same file landing on the same
    // date (e.g. two override instances with no time) — date alone can't tell
    // them apart, so _entry.entry.$vault.$slug.tsx matches on it when present.
    search: { date: occ.date, scope: scope ?? 'single', id: occ.id },
  }
}

export function keyRoute(entryKey: EntryKey) {
  const { vaultId, fileSlug } = parseEntryKey(entryKey)
  return {
    to: '/entry/$vault/$slug' as const,
    params: { vault: vaultId, slug: fileSlug },
    search: {} as { date?: string; scope?: EditScope },
  }
}
