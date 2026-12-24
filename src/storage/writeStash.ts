import { keyToPath, keyVaultId } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import { DEVICE_REF, isWritableVault } from '@/vaultRef'
import type { VaultRef } from '@/vaultRef'
import { confirmDeleted, recordLocalEdit, replayLocalChange } from './cache/files'
import { conflictPath } from './conflictName'
import { warn } from './notifications'
import { journal, hashContent } from './syncJournal'

// ── WRITE STASH ───────────────────────────────────────────────
//
// A cache write is asynchronous (it reads the row before replacing it), and a
// page being reloaded, closed or navigated away is torn down before that read
// returns. An edit or delete committed on `pagehide` was therefore lost. So
// each one is first copied to localStorage, which is synchronous, and the copy
// is removed once the cache write completes. Whatever is still there at
// startup never made it, and is replayed.
//
// One localStorage item per entry, so a newer write replaces an older one's
// copy and two tabs never rewrite each other's.

const PREFIX = 'meridian_unsaved:'

/**
 * Copy a change to localStorage until its cache write completes; `content`
 * null is a delete. Returns the function that removes the copy, which does
 * nothing if a newer change to the same entry has replaced it.
 *
 * Best effort: with storage full or unavailable, the write is only as safe as
 * its own IndexedDB transaction.
 */
export function stashWrite(key: EntryKey, content: string | null, at: number): () => void {
  const value = JSON.stringify({ at, content })
  try { localStorage.setItem(PREFIX + key, value) } catch { /* quota / private mode */ }
  return () => { unstash(PREFIX + key, value) }
}

function unstash(item: string, value: string): void {
  try { if (localStorage.getItem(item) === value) localStorage.removeItem(item) } catch { /* private mode */ }
}

function stashed(): Array<[item: string, value: string]> {
  try {
    return Object.keys(localStorage)
      .filter(item => item.startsWith(PREFIX))
      .map(item => [item, localStorage.getItem(item) ?? ''])
  } catch { return [] }
}

function parseStash(value: string): { at: number; content: string | null } | null {
  try {
    const { at, content } = JSON.parse(value) as { at?: unknown; content?: unknown }
    return typeof at === 'number' && (content === null || typeof content === 'string') ? { at, content } : null
  } catch { return null }
}

/**
 * Put every stashed change into the cache, before anything reads it.
 *
 * A row that changed after the stash was written is left alone. If that would
 * drop an edit, the edit is kept as a conflict copy, as in `resolveCollision`.
 * A stash is removed only once its cache write has completed, so a failure
 * here leaves it for the next start; one for a vault that is gone is dropped.
 */
export async function replayStashedWrites(refs: VaultRef[]): Promise<void> {
  for (const [item, value] of stashed()) {
    const key = item.slice(PREFIX.length) as EntryKey
    const vaultId = keyVaultId(key)
    const path = keyToPath(key)
    const stash = parseStash(value)
    try {
      if (stash && isWritableVault(refs.find(r => r.id === vaultId))) {
        const { at, content } = stash
        const outcome = await replayLocalChange(vaultId, path, content, at)
        // As in `deleteFromBackend`: no push will ever clear this tombstone.
        if (content === null && vaultId === DEVICE_REF.id) await confirmDeleted(vaultId, path)
        if (outcome === 'applied') {
          journal(content === null ? 'delete' : 'edit', vaultId, path, { note: 'replayed' })
        }
        // Still stashed: otherwise it belonged to a live tab, whose own write
        // has landed since and may already have been followed by another.
        if (outcome === 'conflict' && content !== null && localStorage.getItem(item) === value) {
          // Named after the stash, so replaying it twice makes one copy.
          const copy = conflictPath(path, new Date(at))
          await recordLocalEdit(vaultId, copy, content)
          journal('edit', vaultId, copy, { localHash: hashContent(content), note: 'replay-conflict' })
          warn(`${path} changed after your last edit — your version saved as ${copy}.`)
        }
      }
      unstash(item, value)
    } catch (e) {
      console.error(`[vault] could not replay the unsaved change to ${path}:`, e)
    }
  }
}
