import type { StorageBackend, RawFile } from './backend'
import { DEVICE_REF } from '@/vaultRef'
import type { VaultKind } from '@/vaultRef'

/**
 * The vault for entries kept only on this device: its rows in the Dexie cache
 * are the entries themselves, not a copy of something. With no remote, nothing
 * is ever read or pushed through here.
 */
export class DeviceBackend implements StorageBackend {
  readonly id        = DEVICE_REF.id
  readonly name      = DEVICE_REF.name
  readonly kind: VaultKind = 'device'
  readonly readOnly  = false
  readonly hasRemote = false

  statAll(): Promise<Map<string, string>> { return Promise.resolve(new Map<string, string>()) }
  readFiles(): Promise<RawFile[]> { return Promise.resolve([]) }
  readAll(): Promise<RawFile[]> { return Promise.resolve([]) }
  write(): Promise<undefined> { return Promise.resolve(undefined) }
  delete(): Promise<void> { return Promise.resolve() }
  ensurePermission(): Promise<PermissionState> { return Promise.resolve('granted') }
}

const PERSIST_REQUESTED_KEY = 'meridian_persist_requested'

/**
 * Ask the browser, once ever, not to evict this origin's storage. Nothing
 * depends on the answer: a browser may refuse, or still delete the data.
 */
export function requestPersistentStorage(): void {
  try {
    if (localStorage.getItem(PERSIST_REQUESTED_KEY)) return
    localStorage.setItem(PERSIST_REQUESTED_KEY, '1')
    void navigator.storage.persist().catch(() => {})
  } catch { /* storage or the API unavailable */ }
}
