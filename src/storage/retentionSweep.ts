/**
 * The retention sweep — plans/archived-entries.md 4d. Auto-archives entries
 * that are both finished (`model/retention.ts`'s `isEntryFinished`) and old
 * (their file's `lastModified`, per 4b, older than the vault's
 * `retentionDays`). Runs per vault after a successful pulling sync settles
 * (see its call site in `sync.ts`'s `runSync`) — not on a timer, not on
 * render, and unconditional otherwise: no `showArchived`-style preference to
 * consult, since archived-ness is occurrence data, not filter state (see
 * `useCalendarFilter`'s own doc comment on that same point).
 */
import { setArchived, isEntryFinished } from '@/model'
import { isArchived } from '@/occView'
import { isFolderVault } from '@/vaultRef'
import { keyToPath, keyVaultId } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import { getVaultLayer, getVaults, getSnapshot } from '@/storeBridge'
import { commitNext } from '@/storeCommit'
import { cacheLoadAll, cacheGetRecord } from './cache/files'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * When the sweep may archive a file last changed at `lastModified`, or null for
 * never. Absent lastModified — a cache row from before 4b, or a file the backend
 * never reported a modification date for — never archives. Fails safe: see
 * RawFile.lastModified's doc comment.
 */
function archiveDate(lastModified: number | undefined, retentionDays: number): number | null {
  return lastModified === undefined ? null : lastModified + retentionDays * DAY_MS
}

/** `archiveDate` for one entry, read from its cache row — see `EntityPersistence.readArchiveDate`. */
export async function readArchiveDate(key: EntryKey, retentionDays: number): Promise<number | null> {
  const record = await cacheGetRecord(keyVaultId(key), keyToPath(key))
  return archiveDate(record?.lastModified, retentionDays)
}

/**
 * Run the sweep for one vault. A no-op when the vault isn't registered, isn't a
 * folder (`example`/`ical` have no writable side, and a subscription's feed
 * is upstream anyway — plans/archived-entries.md 4c), or has no
 * `retentionDays` set.
 */
export async function sweepRetention(vaultId: string): Promise<void> {
  const ref = getVaults().find(v => v.id === vaultId)
  if (!ref || !isFolderVault(ref) || !ref.retentionDays || ref.retentionDays <= 0) return

  const records = await cacheLoadAll(vaultId)
  const lastModifiedByPath = new Map(records.map(r => [r.path, r.lastModified]))
  const now = Date.now()
  const today = new Date()

  const keys: EntryKey[] = []
  for (const [key, entry] of getVaultLayer(vaultId)) {
    if (isArchived(entry.root) || entry.root.retention === 'keep') continue
    const due = archiveDate(lastModifiedByPath.get(keyToPath(key)), ref.retentionDays)
    if (due === null || due > now) continue
    if (!isEntryFinished(entry.items, today)) continue
    keys.push(key)
  }
  if (keys.length === 0) return

  let next = getSnapshot()
  for (const key of keys) next = setArchived(next, key, true)
  commitNext(next, keys)
}
