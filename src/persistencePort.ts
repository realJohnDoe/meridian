import type { EntryKey } from './fileIO'

/**
 * How the core makes an entry durable, without knowing what "durable" means.
 *
 * **A write carries the entry's content, not just its key.** The storage
 * adapter used to be handed a key alone and left to resolve the content out of
 * the live store for itself — which meant the two sides could disagree about
 * what that key held, and the adapter had no way to tell a genuine change from
 * a store it was reading at the wrong moment. It guessed, with a branch that
 * skipped the write when the entry "looked" incomplete; nothing ever came back
 * to write it, and the entry was lost. Passing the bytes removes the lookup,
 * the guess, and the branch: the adapter's whole job is to make what it was
 * given durable at the key it was given.
 *
 * It also puts the decision that needs the data next to the data. "Is this a
 * write or a delete?" is answered by the committing layer, which is holding the
 * store state that answers it, rather than inferred downstream from an absence.
 */
export interface EntityPersistence {
  /**
   * Make `content` durable as `key`'s file. Resolves to whether it is now
   * stored on this device — false for a failed write and for a sandbox vault,
   * which keeps nothing. Never rejects.
   */
  writeEntity(key: EntryKey, content: string): Promise<boolean>
  deleteEntity(key: EntryKey): void
  /**
   * Cross-vault move. One call rather than a write plus a delete at the call
   * site, so the durability ordering — the target's content durable *before*
   * the source's tombstone — lives in one place and cannot be got wrong by a
   * caller that happens to issue the two in the other order. `content` is the
   * entry as it will exist at `toKey`.
   */
  moveEntity(fromKey: EntryKey, toKey: EntryKey, content: string): void
  /**
   * Move entries out of the device vault into a folder, all of them unless
   * `only` names some: planned, made durable and committed to the store by the
   * adapter, because the store may only change once the rows have. Resolves to
   * old key → new key, or null when it failed and nothing moved. Never rejects.
   */
  moveDeviceEntities(toVaultId: string, only?: EntryKey[]): Promise<ReadonlyMap<EntryKey, EntryKey> | null>
  /**
   * The file as stored on this device, after any write still in flight for it
   * has landed — for the "show file" view. `synced` is whether it has reached
   * (or come from) the remote at least once. Null when nothing is stored: a
   * new entry before its first save, or a vault that keeps no files (Tutorial).
   */
  readFile(key: EntryKey): Promise<{ content: string; synced: boolean } | null>
  /**
   * When the retention sweep may archive `key`, going by the file as stored on
   * this device; null when its age is unknown, which never archives.
   */
  readArchiveDate(key: EntryKey, retentionDays: number): Promise<number | null>
}

let _impl: EntityPersistence | null = null

export function setEntityPersistence(impl: EntityPersistence): void {
  _impl = impl
}

function requireImpl(): EntityPersistence {
  if (!_impl) {
    throw new Error('persistencePort: no EntityPersistence registered — call setEntityPersistence() first')
  }
  return _impl
}

const _lastWrites = new Map<EntryKey, Promise<boolean>>()

export function writeEntity(key: EntryKey, content: string): void {
  _lastWrites.set(key, requireImpl().writeEntity(key, content))
}

/** Whether the latest write of `key` ended up stored on this device — see `writeEntity`. */
export function lastWrite(key: EntryKey): Promise<boolean> {
  return _lastWrites.get(key) ?? Promise.resolve(false)
}

export function deleteEntity(key: EntryKey): void {
  requireImpl().deleteEntity(key)
}

export function moveEntity(fromKey: EntryKey, toKey: EntryKey, content: string): void {
  requireImpl().moveEntity(fromKey, toKey, content)
}

export function moveDeviceEntities(toVaultId: string, only?: EntryKey[]): Promise<ReadonlyMap<EntryKey, EntryKey> | null> {
  return requireImpl().moveDeviceEntities(toVaultId, only)
}

export function readEntityFile(key: EntryKey): Promise<{ content: string; synced: boolean } | null> {
  return requireImpl().readFile(key)
}

/** `EntityPersistence.readArchiveDate`, after the latest write of `key` has landed — any edit restarts the age. */
export async function readArchiveDate(key: EntryKey, retentionDays: number): Promise<number | null> {
  await lastWrite(key)
  return requireImpl().readArchiveDate(key, retentionDays)
}
