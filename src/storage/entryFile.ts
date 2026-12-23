import { keyToPath, keyVaultId } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import { isInFlight } from './inFlight'
import { cacheGetRecord } from './cache/files'

/**
 * One entry's file exactly as stored on this device, for the "show file" view.
 *
 * Waits for any write still in flight for `key` first — an edit committed a
 * moment ago reaches the cache asynchronously, and reading before it lands
 * would show the previous text. The wait is bounded so a stuck write cannot
 * hang the view.
 *
 * `synced` is true once the file has a backend version, i.e. it has been
 * pulled or pushed at least once — the earliest a "view on GitHub" link
 * cannot 404. Null when the cache holds no such file (a new entry before its
 * first save, or a vault that never writes to the cache, like the Tutorial).
 */
export async function readEntryFile(key: EntryKey): Promise<{ content: string; synced: boolean } | null> {
  for (let i = 0; i < 100 && isInFlight(key); i++) await new Promise(r => setTimeout(r, 20))
  const rec = await cacheGetRecord(keyVaultId(key), keyToPath(key))
  if (!rec || rec.status === 'deleted') return null
  return { content: rec.content, synced: rec.version !== undefined }
}
