import { cacheInit, openedDb, vp, type DexieFileRow } from './db'
import { publishCacheChange } from './broadcast'

// ── Types ──────────────────────────────────────────────────────

/**
 * Per-file sync status. Persisted in Dexie as a number (see DIRTY_BY_STATUS
 * below) — no schema/DB-name change, so an existing vault's cache doesn't
 * need a re-import — but every call site outside this file's mapping
 * functions deals only in this named union, so TypeScript can
 * exhaustiveness-check status branches instead of a magic 0/1/2 scattered
 * across sync.ts and its tests. Not exported: external code narrows via
 * `CacheRecord['status']` (see reconcile.test.ts) rather than importing this
 * type name directly, so there's no outside reference to it.
 */
type SyncStatus = 'clean' | 'dirty' | 'deleted'

const DIRTY_BY_STATUS: Record<SyncStatus, number> = { clean: 0, dirty: 1, deleted: 2 }
const STATUS_BY_DIRTY: Record<number, SyncStatus> = { 0: 'clean', 1: 'dirty', 2: 'deleted' }

function toStatus(dirty: number): SyncStatus {
  return STATUS_BY_DIRTY[dirty] ?? 'clean'
}

/** Public shape returned by this module's query functions. */
export interface CacheRecord {
  /** Primary key: `${vaultId}::${path}` */
  vaultPath: string
  vaultId:   string
  path:      string
  content:   string
  status:    SyncStatus
  updatedAt: number
  /**
   * Opaque base-version token from the backend the content was last synced
   * against (FS: `${lastModified}:${size}`, GitHub: blob SHA). Used to detect
   * drift. Undefined for files created locally that were never pulled/pushed.
   */
  version?:  string
  /**
   * The backend's content at `version` — the ancestor this record's pending
   * change was made from, for a three-way merge on collision and for a
   * version-less tombstone's "is this still the file I meant to delete".
   * Dirty records and tombstones; see `DexieFileRow.baseContent`.
   */
  baseContent?: string
  /** Content of a push still unanswered — see `DexieFileRow.attempted`. */
  attempted?: string
  /** The retention sweep's age signal — see `DexieFileRow.lastModified`. */
  lastModified?: number
}

function toCacheRecord(r: DexieFileRow): CacheRecord {
  return {
    vaultPath: r.vaultPath, vaultId: r.vaultId, path: r.path, content: r.content,
    status: toStatus(r.dirty), updatedAt: r.updatedAt, version: r.version,
    baseContent: r.baseContent, attempted: r.attempted, lastModified: r.lastModified,
  }
}

// ── Cache CRUD ─────────────────────────────────────────────────
//
// Nine transitions cover every way a record's status can legitimately change.
// Each is a single transaction with its precondition built in, so "don't
// clobber a locally-modified record" is not a rule call sites must remember —
// there is no function that does an unconditional clean write except
// setResolvedClean, which exists solely for resolveCollision's two
// intentional overwrites (the local content has already been copied out by
// the time it's called).
//
// Every one of them that changes a row's `content` also calls
// publishCacheChange, so the other views of this vault hear about it — see
// broadcast.ts. Four deliberate exceptions: markPushing, which
// only notes what is being sent; markPushed, because neither of
// its branches changes content (it writes back either exactly what was
// pushed — already announced when recordLocalEdit staged it — or the row it
// found, untouched); cacheDeleteAll, whose caller is removing the vault from
// this device entirely and whose cross-view story is the vault registry's,
// not a file's; and backfillLastModified, which patches only an age signal no
// view renders. `version` is not store state, so nobody listens for it
// either way.
//
// The call always follows the transaction rather than sitting inside it: a
// listener re-reads the row the instant it hears, and there is no second
// announcement if it gets there first.

/**
 * The row for a local change on top of `existing`: a dirty edit, or a
 * tombstone when `content` is null. `updatedAt` is when the user made the
 * change, not when it reached Dexie, so that a stashed change can be ordered
 * against the row (see `replayLocalChange`).
 */
function localChangeRow(
  existing: DexieFileRow | undefined, vaultId: string, path: string, content: string | null, updatedAt: number,
): DexieFileRow {
  return {
    vaultPath: vp(vaultId, path), vaultId, path, content: content ?? '',
    dirty: content === null ? DIRTY_BY_STATUS.deleted : DIRTY_BY_STATUS.dirty, updatedAt,
    version: existing?.version,
    baseContent: baseFor(existing),
    attempted: existing?.attempted,
    lastModified: updatedAt,
  }
}

/**
 * Records a local edit (status: dirty). Preserves the existing record's
 * `version` — the *base* backend token the edit derives from — so collision
 * detection can tell whether the backend has drifted since we last synced. A
 * brand-new file has no base version (undefined).
 */
export async function recordLocalEdit(vaultId: string, path: string, content: string, at = Date.now()): Promise<void> {
  const d = await cacheInit()
  const key = vp(vaultId, path)
  const wrote = await d.transaction('rw', d.files, async () => {
    const existing = await d.files.get(key)
    if (existing && existing.content === content) return false
    await d.files.put(localChangeRow(existing, vaultId, path, content, at))
    return true
  })
  if (wrote) publishCacheChange(vaultId, [path])
}

/**
 * Apply a change stashed at `at` by a page that may have died before its own
 * cache write landed (see `../writeStash.ts`), unless the row already holds it
 * or has moved on since. `content` null is a delete.
 *
 * Resolves `'conflict'` when a stashed *edit* lost to a newer live row, i.e.
 * its content is nowhere in the cache; the caller decides where it goes. A
 * delete that lost to a newer edit, or an edit to a file deleted since, is
 * simply out of date.
 */
export async function replayLocalChange(
  vaultId: string, path: string, content: string | null, at: number,
): Promise<'applied' | 'stale' | 'conflict'> {
  const d = await cacheInit()
  const key = vp(vaultId, path)
  const outcome = await d.transaction('rw', d.files, async () => {
    const existing = await d.files.get(key)
    const live = existing && existing.dirty !== DIRTY_BY_STATUS.deleted
    if (content === null ? !live : live && existing.content === content) return 'stale'
    if (existing && existing.updatedAt > at) return live && content !== null ? 'conflict' : 'stale'
    await d.files.put(localChangeRow(existing, vaultId, path, content, at))
    return 'applied'
  })
  if (outcome === 'applied') publishCacheChange(vaultId, [path])
  return outcome
}

/**
 * Move rows from one vault to another in one transaction, for a source vault
 * with no remote to tell: each becomes a dirty row with no base version in the
 * target, and the source rows are gone. A page that dies midway leaves all of
 * them moved or none.
 *
 * Writes nothing and resolves false unless every source row still holds the
 * content it was `planned` from and no target path has a row, so the caller can
 * plan again. Another tab may have written either since.
 */
export async function moveRows(
  fromVaultId: string, toVaultId: string,
  files: Array<{ from: string; planned: string; to: string; content: string }>,
): Promise<boolean> {
  const d = await cacheInit()
  const at = Date.now()
  const sourceIds = files.map(f => vp(fromVaultId, f.from))
  const moved = await d.transaction('rw', d.files, async () => {
    const sources = await d.files.bulkGet(sourceIds)
    const targets = await d.files.bulkGet(files.map(f => vp(toVaultId, f.to)))
    const asPlanned = files.every(({ planned }, i) => {
      const source = sources[i]
      return source && source.dirty !== DIRTY_BY_STATUS.deleted && source.content === planned && !targets[i]
    })
    if (!asPlanned) return false
    await d.files.bulkPut(files.map(f => localChangeRow(undefined, toVaultId, f.to, f.content, at)))
    await d.files.bulkDelete(sourceIds)
    return true
  })
  if (moved) {
    publishCacheChange(toVaultId, files.map(f => f.to))
    publishCacheChange(fromVaultId, files.map(f => f.from))
  }
  return moved
}

/**
 * The ancestor content to carry onto a record about to go dirty.
 *
 * A clean record's own content *is* the ancestor — this is the moment it gets
 * captured, since the next edit will overwrite `content` with the local
 * version. A record already dirty keeps the base its first edit captured, so a
 * run of keystrokes still merges against what the backend actually holds
 * rather than against the previous keystroke.
 *
 * A dirty row written before `baseContent` existed answers `undefined` — the
 * fallback must not be `existing.content`, which for a dirty row is the local
 * edit itself: a merge told that base equals local concludes the local side
 * changed nothing and silently takes the remote, discarding the user's work.
 */
function baseFor(existing: DexieFileRow | undefined): string | undefined {
  if (!existing) return undefined
  return existing.dirty === DIRTY_BY_STATUS.clean ? existing.content : existing.baseContent
}

/** Unconditional clean write — used only by resolveCollision, where the
 * local content has already been copied out to a conflict-copy path first. */
export async function setResolvedClean(vaultId: string, path: string, content: string, version?: string): Promise<void> {
  const d = await cacheInit()
  await d.files.put({ vaultPath: vp(vaultId, path), vaultId, path, content, dirty: DIRTY_BY_STATUS.clean, updatedAt: Date.now(), version, lastModified: Date.now() })
  publishCacheChange(vaultId, [path])
}

/** Remember what a push is about to send, before it goes out — see `DexieFileRow.attempted`. */
export async function markPushing(vaultId: string, path: string, content: string): Promise<void> {
  const d = await cacheInit()
  await d.files.update(vp(vaultId, path), { attempted: content })
}

/**
 * Mark a pushed record clean — but only if it still holds the content we
 * pushed. A local edit can land during the push's network round trip; an
 * unconditional put would overwrite it AND clear its dirty status, losing it
 * silently (the store keeps it, so nothing looks wrong until a reload).
 * When the content moved on, keep status/content as-is and only advance
 * `version`, so the next push CASes against what we just wrote. Also does the
 * right thing for a tombstone staged mid-push: content '' !== the pushed
 * content, so the tombstone survives and inherits the fresh blob SHA.
 */
export async function markPushed(
  vaultId: string, path: string, pushedContent: string, version?: string,
): Promise<void> {
  const d = await cacheInit()
  const key = vp(vaultId, path)
  await d.transaction('rw', d.files, async () => {
    const existing = await d.files.get(key)
    if (existing && existing.content !== pushedContent) {
      // The record moved on mid-push, so it stays dirty — but the backend now
      // holds `pushedContent`, so that, not the older ancestor, is what its
      // next collision has to merge against.
      await d.files.put({ ...existing, version, updatedAt: Date.now(), baseContent: pushedContent, attempted: undefined })
      return
    }
    // Clean again: content is its own ancestor, so no separate base is kept.
    await d.files.put({ vaultPath: key, vaultId, path, content: pushedContent, dirty: DIRTY_BY_STATUS.clean, updatedAt: Date.now(), version, lastModified: existing?.lastModified ?? Date.now() })
  })
}

/**
 * Adopt the result of a three-way merge that has already been written to the
 * backend — the record's local edit is *inside* `mergedContent`, so replacing
 * it is preserving it, not discarding it.
 *
 * `markPushed` cannot serve here: its precondition is "the record still holds
 * exactly what we pushed", and a merge deliberately writes something the
 * record never held. It would take its diverged branch every time and leave
 * the pre-merge local content dirty, which the next cycle would push straight
 * back over the merge.
 *
 * So the precondition is the one that actually matters — the record still
 * holds the content that *went into* the merge. When it doesn't, a further
 * edit landed during the round trip and stays dirty, re-based on the merged
 * content the backend now holds.
 */
export async function markMerged(
  vaultId: string, path: string, mergedFrom: string, mergedContent: string, version?: string,
): Promise<void> {
  const d = await cacheInit()
  const key = vp(vaultId, path)
  const wrote = await d.transaction('rw', d.files, async () => {
    const existing = await d.files.get(key)
    if (existing && existing.content !== mergedFrom) {
      await d.files.put({ ...existing, version, updatedAt: Date.now(), baseContent: mergedContent, attempted: undefined })
      return false
    }
    await d.files.put({ vaultPath: key, vaultId, path, content: mergedContent, dirty: DIRTY_BY_STATUS.clean, updatedAt: Date.now(), version, lastModified: Date.now() })
    return true
  })
  if (wrote) publishCacheChange(vaultId, [path])
}

/** Rows per `applyRemoteBatch` transaction. */
const REMOTE_BATCH_CHUNK = 500

/**
 * Bulk-write freshly-pulled remote content as clean — but skip any record a
 * local edit or delete has touched since the caller's cacheLoadAll snapshot
 * (reconcileWithBackend awaits a network read between that snapshot and this
 * call, a real window). Overwriting such a record would clean-stamp
 * now-stale remote content over it, discarding the local change the same way
 * the single-record setResolvedClean used to (see markPushed). Skipped
 * records keep their stale base `version`, so the next push CASes against it
 * and correctly detects the conflict rather than silently winning.
 *
 * Returns the paths actually written, and hands each chunk's to `onCommit` as
 * soon as it commits, so the caller only merges those into the store — a
 * skipped path's cache and store both keep whatever they held (typically the
 * user's still-in-progress edit) rather than either the pre-edit snapshot or
 * the now-superseded remote content. Merging per chunk matters because a later
 * chunk can throw, or the user can edit while it is in flight: a committed row
 * the store hasn't seen is one the next edit silently overwrites.
 *
 * One transaction per chunk, not per pull: a single transaction held the
 * store for 21 s at 30 000 rows on first connect (2026-08-28). Each chunk's
 * dirty check and write share a transaction, so a concurrent local edit still
 * can't be clean-stamped over.
 */
export async function applyRemoteBatch(
  vaultId: string,
  records: Array<{ path: string; content: string; version?: string; lastModified?: number }>,
  onCommit?: (paths: string[]) => void,
): Promise<string[]> {
  const d = await cacheInit()
  const now = Date.now()
  const written: string[] = []
  for (let i = 0; i < records.length; i += REMOTE_BATCH_CHUNK) {
    const chunk = records.slice(i, i + REMOTE_BATCH_CHUNK)
    const committed = await d.transaction('rw', d.files, async () => {
      const existingRecords = await d.files.bulkGet(chunk.map(r => vp(vaultId, r.path)))
      const toPut: DexieFileRow[] = []
      chunk.forEach((r, j) => {
        const existing = existingRecords[j]
        if (existing && existing.dirty !== DIRTY_BY_STATUS.clean) return
        toPut.push({ vaultPath: vp(vaultId, r.path), vaultId, ...r, dirty: DIRTY_BY_STATUS.clean, updatedAt: now })
      })
      if (toPut.length > 0) await d.files.bulkPut(toPut)
      return toPut.map(r => r.path)
    })
    written.push(...committed)
    publishCacheChange(vaultId, committed)
    onCommit?.(committed)
  }
  return written
}

/**
 * One record, or undefined when the cache has never held that path. The
 * whole-vault `cacheLoadAll` is the wrong tool for a caller that wants a
 * single file's status (`settlePendingMoves` asking whether one entry has
 * reached its remote yet) — this is a primary-key lookup instead of a scan.
 */
export async function cacheGetRecord(vaultId: string, path: string): Promise<CacheRecord | undefined> {
  const d = await cacheInit()
  const row = await d.files.get(vp(vaultId, path))
  return row ? toCacheRecord(row) : undefined
}

export async function cacheLoadAll(vaultId: string): Promise<CacheRecord[]> {
  const d = await cacheInit()
  const rows = await d.files.where('vaultId').equals(vaultId).toArray()
  return rows.map(toCacheRecord)
}

/** Whether this vault has any file that is not staged for delete. */
export async function cacheHasLiveFiles(vaultId: string): Promise<boolean> {
  const d = await cacheInit()
  return !!await d.files.where('vaultId').equals(vaultId).filter(r => r.dirty !== DIRTY_BY_STATUS.deleted).first()
}

/** Removes a record entirely — a confirmed push of a pending delete, a
 * reconcile evicting a row that genuinely no longer exists on the backend, or a
 * delete in the device vault, which has no backend to tell. */
export async function confirmDeleted(vaultId: string, path: string): Promise<void> {
  const d = await cacheInit()
  await d.files.delete(vp(vaultId, path))
  publishCacheChange(vaultId, [path])
}

export async function cacheGetDirty(vaultId: string): Promise<CacheRecord[]> {
  const d = await cacheInit()
  const rows = await d.files.where('vaultId').equals(vaultId).filter(r => r.dirty === DIRTY_BY_STATUS.dirty).toArray()
  return rows.map(toCacheRecord)
}

/**
 * Stage a pending remote delete (status: deleted). The file is removed from
 * the UI immediately but the backend delete is deferred to the next sync
 * (pushDirty). The base version is preserved so GitHub's delete API can use
 * it as the required blob SHA even after a page reload.
 *
 * `baseContent` is preserved for the case where the version is *not* — the
 * tombstone's answer to "what did this device think was at that path". A
 * version-less tombstone is ambiguous: the file may be this device's own, with
 * its token lost mid-flight, or it may be a draft that never synced and whose
 * path some other device has since filled with a file this one has never seen.
 * Deleting is right in the first case and destroys someone's work in the
 * second, and `pushDirty` can only tell them apart by comparing what is at the
 * path against what we last knew was there (#1017).
 *
 * `content` is still blanked — the tombstone is not a copy of the file, and
 * the delete-undo path re-serializes from the store, not from here. `baseFor`
 * is what the backend held, which for a clean record is its content and for a
 * dirty one is the ancestor its unpushed edit was made from; a record that has
 * never been pulled or pushed answers `undefined`, which is exactly the "we
 * have never seen anything at this path" that must not delete.
 */
export async function recordLocalDelete(vaultId: string, path: string, at = Date.now()): Promise<void> {
  const d = await cacheInit()
  const key = vp(vaultId, path)
  const existing = await d.files.get(key)
  await d.files.put(localChangeRow(existing, vaultId, path, null, at))
  publishCacheChange(vaultId, [path])
}

export async function cacheGetTombstones(vaultId: string): Promise<CacheRecord[]> {
  const d = await cacheInit()
  const rows = await d.files.where('vaultId').equals(vaultId).filter(r => r.dirty === DIRTY_BY_STATUS.deleted).toArray()
  return rows.map(toCacheRecord)
}

export async function cacheDirtyCount(vaultId: string): Promise<number> {
  const d = openedDb()
  if (!d) return 0
  try {
    return await d.files.where('vaultId').equals(vaultId)
      .filter(r => r.dirty === DIRTY_BY_STATUS.dirty || r.dirty === DIRTY_BY_STATUS.deleted).count()
  }
  catch { return 0 }
}

/**
 * Patch `lastModified` onto already-clean rows that reconcile found missing
 * one but unchanged — see `StorageBackend.readDates` and its call site in
 * `reconcileWithBackend`. Content, version and status are untouched, so this
 * skips a row that went dirty since the caller's snapshot: an edit in flight
 * owns that row's fate now, not a date lookup that raced it.
 */
export async function backfillLastModified(vaultId: string, dates: Map<string, number>): Promise<void> {
  if (dates.size === 0) return
  const d = await cacheInit()
  await d.transaction('rw', d.files, async () => {
    const paths = Array.from(dates.keys())
    const existingRows = await d.files.bulkGet(paths.map(p => vp(vaultId, p)))
    const toPut: DexieFileRow[] = []
    for (const existing of existingRows) {
      if (!existing || existing.dirty !== DIRTY_BY_STATUS.clean) continue
      toPut.push({ ...existing, lastModified: dates.get(existing.path) })
    }
    if (toPut.length > 0) await d.files.bulkPut(toPut)
  })
}

export async function cacheDeleteAll(vaultId: string): Promise<void> {
  const d = await cacheInit()
  await d.files.where('vaultId').equals(vaultId).delete()
}
