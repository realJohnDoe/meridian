import { flushActiveAutoSave } from '@/autoSaveFlushPort'
import { keyToPath, pathToKey } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import { planGroupMove, serializeEntry } from '@/model'
import type { GroupMove } from '@/model'
import { getEntries, getSlugSnapshot, getVaultLayer, replaceFavorite, setData } from '@/storeBridge'
import type { Entries } from '@/types'
import { DEVICE_REF } from '@/vaultRef'
import { getBackend } from './backends'
import { cacheLoadAll, moveRows } from './cache/files'
import { deleteFromBackend, writeEntityToCache } from './entityWrites'
import { getInFlightPaths } from './inFlight'
import { notify, notifyError } from './notifications'
import { parseFiles } from './parseReport'
import { hashContent, journal } from './syncJournal'
import { scheduleAutoPush } from './syncScheduler'
import { updateSyncUI } from './syncUI'
import { republishVaults } from './vaultRegistry'

const MAX_ATTEMPTS = 5

/** Resolves once every device write already started has reached the cache. */
async function deviceWritesSettled(): Promise<void> {
  for (let i = 0; getInFlightPaths(DEVICE_REF.id).size > 0; i++) {
    if (i === 250) throw new Error('an earlier change is still being saved')
    await new Promise(r => setTimeout(r, 20))
  }
}

/**
 * Move entries from the device vault into a folder: the given ones, or all of
 * them. Resolves to old key → new key, or null when the move failed and
 * everything is still on the device (already notified).
 *
 * Not the staged move of `moveEntry.ts`: that one waits for a remote to confirm
 * the copy, and releases the held delete in a sync cycle the device vault never
 * runs. Both vaults' rows are in one table here and the device vault has no
 * remote, so a single transaction moves everything or nothing.
 *
 * Planned from the rows rather than the store, because the rows are what moves:
 * one another tab changed since is planned again (see `moveRows`), and one that
 * doesn't parse isn't in the plan and stays on the device.
 */
export async function moveDeviceEntriesInCache(
  toVaultId: string, only?: EntryKey[],
): Promise<ReadonlyMap<EntryKey, EntryKey> | null> {
  const to = getBackend(toVaultId)
  if (!to || to.readOnly) {
    notify('Move failed: the folder must be connected and writable.')
    return null
  }
  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      flushActiveAutoSave()
      await deviceWritesSettled()
      const stored = getEntries()
      const rows = (await cacheLoadAll(DEVICE_REF.id)).filter(r => r.status !== 'deleted')
      const { entries } = parseFiles(rows, DEVICE_REF.id)
      // The folder's rows too: a delete waiting to be pushed still holds its
      // path, and another tab may have added a file this one doesn't know of.
      const targetKeys = (await cacheLoadAll(toVaultId)).map(r => pathToKey(toVaultId, r.path))
      const snapshot = getSlugSnapshot()
      const move = planGroupMove({
        ...snapshot,
        entries:    new Map([...getVaultLayer(toVaultId), ...entries]),
        listedKeys: new Set([...snapshot.listedKeys ?? [], ...targetKeys]),
      }, only ?? entries.keys(), toVaultId)

      const moved: Entries = new Map()
      const files = rows.flatMap(row => {
        const from = pathToKey(DEVICE_REF.id, row.path)
        const key = move.keys.get(from)
        if (!key) return []
        const entry = move.relocate(entries.get(from)!)
        moved.set(from, entry)
        return [{ from: row.path, planned: row.content, to: keyToPath(key), content: serializeEntry(entry.items, entry.root) }]
      })
      if (!await moveRows(DEVICE_REF.id, toVaultId, files)) continue

      const late = commitToStore(move, moved, stored)
      for (const f of files) {
        journal('edit', toVaultId, f.to, { localHash: hashContent(f.content), bytes: f.content.length, note: 'from-device' }, to.kind)
      }
      updateSyncUI(to)
      scheduleAutoPush(to)
      void settle(late).catch((e: unknown) => { console.error('[vault] cleaning up after a device move failed:', e) })
      return move.keys
    }
    throw new Error('the entries kept changing')
  } catch (e) {
    console.error('[vault] moveDeviceEntriesInCache failed:', e)
    notifyError('Move failed, everything is still on this device', e)
    return null
  }
}

/**
 * Re-key the moved entries in the store. Returns those edited since `stored`
 * was read, too late to be in the rows that moved: old key → the entry with
 * that edit, at its new key.
 */
function commitToStore(move: GroupMove, moved: Entries, stored: Entries): Entries {
  // Into the store while the open editor's entry still has its old key.
  flushActiveAutoSave()
  const next = new Map(getEntries())
  const late: Entries = new Map()
  for (const [from, planned] of moved) {
    const current = next.get(from)
    const edited = current && current !== stored.get(from) ? move.relocate(current) : undefined
    if (edited) late.set(from, edited)
    next.delete(from)
    next.set(planned.key, edited ?? planned)
  }
  setData(next)
  for (const [from, to] of move.keys) replaceFavorite(from, to)
  return late
}

/** Save the late edits at their new keys, and unregister the device vault if it is empty now. */
async function settle(late: Entries): Promise<void> {
  if (late.size > 0) {
    for (const { key, items, root } of late.values()) await writeEntityToCache(key, serializeEntry(items, root))
    // Each edit's own write put its device row back; wait for it, then remove it.
    await deviceWritesSettled()
    for (const from of late.keys()) await deleteFromBackend(from)
  }
  await republishVaults()
}
