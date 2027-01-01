import { startOfToday } from 'date-fns'
import { isStandaloneOcc, type Roots } from '@/types'
import { applyEdit, fmtISO, newEntryKey } from '@/model'
import type { EditFields } from '@/model'
import { keySlug, keyVaultId } from './fileIO'
import type { EntryKey } from './fileIO'
import type { RouteSeed } from './entryRoute'
import { readVaultStringArray, writeVaultJSON } from '@/lib/vaultStorage'
import { getDefaultVaultId, getEntries, getSlugSnapshot } from './storeBridge'
import { commitNext } from './storeCommit'
import { useStore } from './store'

/**
 * What a new entry starts as and how its file is created — shared by the
 * editor and by the search bar's Enter, which creates without opening it.
 * A root leaf so the latter doesn't load CodeMirror with the `@/editor` barrel.
 */

// ── PER-VAULT DEFAULTS ────────────────────────────────────────

/**
 * Per-vault localStorage key (see `lib/vaultStorage`) for the lists a new entry
 * starts out on — `EntryKey`s of entries in that vault. Not applied when an
 * entry is promoted from a checklist line: that line already sits on a list.
 */
const DEFAULT_LISTS_KEY = 'meridian_default_lists'

export const storedDefaultLists = (vaultId: string): EntryKey[] =>
  readVaultStringArray(DEFAULT_LISTS_KEY, vaultId) as EntryKey[]

/**
 * A vault's default lists that still exist. A list that was deleted (here or by
 * a sync) simply stops counting; the stale key is dropped from storage the next
 * time the setting is edited.
 */
export function liveDefaultLists(vaultId: string, roots: Roots): EntryKey[] {
  return storedDefaultLists(vaultId).filter((k): k is EntryKey => roots.has(k))
}

/** Per-vault key for the participants a new entry starts out with. Keep byte-identical: it is what existing users' saved defaults sit under. */
const DEFAULT_PARTICIPANTS_KEY = 'meridian_default_participants'

export const defaultParticipants = (vaultId: string): string[] =>
  readVaultStringArray(DEFAULT_PARTICIPANTS_KEY, vaultId)

export const saveDefaultParticipants = (vaultId: string, list: string[]): void =>
  writeVaultJSON(DEFAULT_PARTICIPANTS_KEY, vaultId, list)

export const saveDefaultLists = (vaultId: string, keys: EntryKey[]): void =>
  writeVaultJSON(DEFAULT_LISTS_KEY, vaultId, keys)

// ── CREATING ──────────────────────────────────────────────────

/**
 * Which vault a new entry lands in: the one picked for it, else the default,
 * which is the device vault while no folder is connected. Null when no vault is
 * loaded.
 */
export const newEntryVault = (picked?: string | null): string | null =>
  picked ?? getDefaultVaultId()

/** The fields a new entry in `vaultId` starts with. Its default lists are not among them: those are links in other files. */
export function newEntryFields(vaultId: string | null, title: string, seed?: RouteSeed): EditFields {
  const itemType = seed?.itemType ?? 'task'
  return {
    title,
    body: '',
    tags: [],
    items: [],
    participants: vaultId ? defaultParticipants(vaultId) : [],
    meanwhile: [],
    tracked: itemType === 'task',
    done: false,
    priority: null,
    scheduled: itemType === 'note' || seed?.date === null ? null : { date: seed?.date ?? fmtISO(startOfToday()), time: seed?.time ?? '' },
    duration: seed?.duration ?? '',
    repeat: null,
  }
}

/** The lists a new entry in `vaultId` goes on: those picked for it, else the vault's default lists. */
export const newEntryLists = (vaultId: string, roots: Roots, seed?: RouteSeed): EntryKey[] =>
  // Picked lists can come from a URL, so check them: a link never crosses vaults.
  seed?.lists?.filter(k => roots.has(k) && keyVaultId(k) === vaultId) ?? liveDefaultLists(vaultId, roots)

/**
 * Create a new entry's file in `vaultId`, or upsert onto the one `draftId`
 * already made (see `applyNew`). Returns the key actually written, which is not
 * always `titleToSlug(title)`: a slug that is taken gets a free one instead.
 */
export function createEntry(fields: EditFields, vaultId: string, draftId?: string): EntryKey {
  // Not `getSnapshot()`: allocation has to see every slug this vault already
  // owns, including the two kinds that are absent from `entries` — a file that
  // failed to parse (no root, so it looks free) and one the backend has listed
  // but this device has not pulled yet. See `getSlugSnapshot`.
  const snapshot = getSlugSnapshot()
  const key = newEntryKey(snapshot, vaultId, fields.title, draftId)
  commitNext(applyEdit(snapshot, null, 'all', fields, { vaultId, draftId }), [key])
  return key
}

/**
 * Create an entry in one step, on its lists (see `newEntryLists`). Null when there is
 * nowhere to put it.
 *
 * `undo` removes the file and only the links written here, from the lists as
 * they are by then: restoring a snapshot of a list would also take off
 * whatever was added to it since.
 */
export function addEntry(title: string, seed?: RouteSeed): { key: EntryKey; lists: EntryKey[]; undo: () => void } | null {
  const vaultId = newEntryVault(seed?.vault)
  if (!vaultId) return null
  const key = createEntry(newEntryFields(vaultId, title, seed), vaultId)
  const slug = keySlug(key)
  const lists = newEntryLists(vaultId, useStore.getState().roots, seed).filter(list => addItemLink(list, slug))
  return {
    key,
    lists,
    undo: () => {
      const entries = new Map(getEntries())
      if (!entries.delete(key)) return
      commitNext({ entries }, [key])
      lists.forEach(list => { removeItemLink(list, slug) })
    },
  }
}

/** Put an entry that was added without a date on `date`. */
export function scheduleEntry(key: EntryKey, date: string): void {
  const entries = getEntries()
  const entry = entries.get(key)
  if (!entry) return
  const [item, ...rest] = entry.items
  if (!isStandaloneOcc(item)) return
  commitNext({ entries: new Map(entries).set(key, { ...entry, items: [{ ...item, date }, ...rest] }) }, [key])
}

// ── LIST LINKS ────────────────────────────────────────────────

// `target` is an EntryKey (which file's `items:` list is edited) but `sourceSlug`
// is a BARE slug — it is written into that file as `[[sourceSlug]]`, and a file
// never carries a vault id. The two halves are deliberately different types here;
// before `EntryKey` was branded, passing one where the other belonged compiled.

/** Add `[[sourceSlug]]` to `target`'s items list. False when there was nothing to add. */
export function addItemLink(target: EntryKey, sourceSlug: string): boolean {
  const entries = getEntries()
  const entry = entries.get(target)
  if (!entry) return false
  const stored = `[[${sourceSlug}]]`
  if (entry.root.items.includes(stored)) return false
  const next = new Map(entries)
  next.set(target, { ...entry, root: { ...entry.root, items: [...entry.root.items, stored] } })
  commitNext({ entries: next }, [target])
  return true
}

/** Remove `[[sourceSlug]]` from `target`'s items list. */
export function removeItemLink(target: EntryKey, sourceSlug: string): void {
  const entries = getEntries()
  const entry = entries.get(target)
  if (!entry) return
  const stored = `[[${sourceSlug}]]`
  const next = new Map(entries)
  next.set(target, { ...entry, root: { ...entry.root, items: entry.root.items.filter(i => i !== stored) } })
  commitNext({ entries: next }, [target])
}
