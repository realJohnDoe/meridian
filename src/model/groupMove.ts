import { entryKey, keySlug, keyVaultId, parseEntryKey } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import { buildResolveIndex, parseSingleWikilink, parseWikilinks } from '@/wikilinks'
import type { Entry, FileMetadata, StoreItem } from '@/types'
import { freeEntryKey } from './storeOps'
import type { StoreData } from './storeOps'

/** Where a group of entries lands in another vault, and what each becomes there. */
export interface GroupMove {
  /** Old key → new key, for every entry that moves. */
  keys: ReadonlyMap<EntryKey, EntryKey>
  /** One of the group's entries as it will exist in the target vault. */
  relocate: (entry: Entry) => Entry
}

/**
 * Plan moving `moving`, all from one vault, into `toVaultId` with the links
 * between them intact.
 *
 * Unlike a single `moveEntryKey`, whose links break because what they point at
 * stays behind, a group takes its targets along. A link to another entry of the
 * group is rewritten to that entry's new slug whenever it would not find it in
 * the target by itself: the entry was renamed on a clash, or the link names it
 * by title and the target has an unrelated file with that name. Every other
 * link, one that resolved to nothing included, stays as written.
 *
 * `data` holds both vaults. Participants are kept, also unlike `moveEntryKey`:
 * the device vault has no address book of its own, so they are only what the
 * user typed.
 */
export function planGroupMove(data: StoreData, moving: Iterable<EntryKey>, toVaultId: string): GroupMove {
  // Links ignore case, so a slug that differs only in case is taken too: no
  // link could tell the two files apart.
  const lowerKey = (vaultId: string, key: EntryKey) => entryKey(vaultId, keySlug(key).toLowerCase())
  const taken = new Set([...data.entries.keys(), ...data.unreadableKeys ?? [], ...data.listedKeys ?? []]
    .map(key => lowerKey(keyVaultId(key), key)))
  const keys = new Map<EntryKey, EntryKey>()
  for (const from of moving) {
    if (!data.entries.has(from)) continue
    const wanted = lowerKey(toVaultId, from)
    const free = freeEntryKey({ entries: new Map(), listedKeys: taken }, toVaultId, keySlug(wanted))
    taken.add(free)
    // The slug as it was, plus whatever suffix made it free.
    keys.set(from, entryKey(toVaultId, keySlug(from) + free.slice(wanted.length)))
  }

  const roots = new Map<EntryKey, FileMetadata>()
  for (const [key, entry] of data.entries) roots.set(key, entry.root)
  const before = buildResolveIndex(roots)
  // Moved entries go last, so an entry already in the target wins a shared title.
  for (const [from, to] of keys) {
    const root = roots.get(from)!
    roots.delete(from)
    roots.set(to, { ...root, ...parseEntryKey(to) })
  }
  const after = buildResolveIndex(roots).get(toVaultId)

  /** The slug `ref` must be rewritten to, or undefined to leave it alone. */
  const newRef = (ref: string, fromVaultId: string): string | undefined => {
    const target = before.get(fromVaultId)?.get(ref.toLowerCase())
    const to = target && keys.get(target)
    return to && after?.get(ref.toLowerCase()) !== to ? keySlug(to) : undefined
  }
  const wikilink = (ref: string, label?: string) => label ? `[[${ref}|${label}]]` : `[[${ref}]]`

  const relocate = (entry: Entry): Entry => {
    const key = keys.get(entry.key) ?? entry.key
    const fromVaultId = keyVaultId(entry.key)
    const relocateItem = (item: StoreItem): StoreItem => ({ ...item, entryKey: key })
    const relocateListItem = (raw: string): string => {
      const link = parseSingleWikilink(raw)
      const ref = newRef(link?.ref ?? raw, fromVaultId)
      if (!ref) return raw
      return link ? wikilink(ref, link.label) : ref
    }
    let body = entry.root.body
    // Last first, so the earlier links' positions stay valid.
    for (const link of parseWikilinks(body ?? '').reverse()) {
      const ref = newRef(link.ref, fromVaultId)
      if (body && ref) body = body.slice(0, link.start) + wikilink(ref, link.label) + body.slice(link.end)
    }
    const [head, ...tail] = entry.items
    return {
      key,
      root:  { ...entry.root, ...parseEntryKey(key), items: entry.root.items.map(relocateListItem), body },
      items: [relocateItem(head), ...tail.map(relocateItem)],
    }
  }
  return { keys, relocate }
}
