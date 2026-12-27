/**
 * Unit tests for the effectful sync core in sync.ts: pushDirty's collision and
 * tombstone-conflict handling, runSync's auth-retry-after-401 logic, and the
 * exponential backoff that gates autoSyncTick.
 *
 * sync.ts is exercised only through its public surface (syncToBackend,
 * autoSyncTick, resetSyncBackoff) — pushDirty/resolveCollision/runSync are
 * module-private. `@/storage/cache/files`, `@/storeBridge`, and
 * `@/storage/notifications` are replaced with in-memory fakes so the test
 * doesn't need Dexie/IndexedDB or a DOM-backed zustand store/sonner toast.
 * `@/storage/inFlight` is deliberately NOT mocked — it holds no Dexie state,
 * so the real refcounted registry is what these tests exercise.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { StorageBackend, RawFile } from '@/storage/backend'
import type { VaultKind } from '@/vaultRef'
import type { VaultAttention } from '@/store'
import { ConflictError, AuthSyncError, TransientSyncError } from '@/storage/conflictError'
import type * as MeridianModel from '@/model'
import { entryKey } from '@/fileIO'
import type { EntryKey } from '@/fileIO'

// ── Hoisted shared fakes (referenced by the vi.mock factories below, which
// run before the rest of this file's top-level code) ──────────────────────

const { cacheStore, pendingMoves, storeState, notifyFns, roundTripLossMock } = vi.hoisted(() => ({
  pendingMoves: [] as Array<{ id: string; fromKey: EntryKey; toKey: EntryKey; startedAt: number }>,
  cacheStore: new Map<string, {
    vaultPath: string; vaultId: string; path: string; content: string
    status: 'clean' | 'dirty' | 'deleted'; updatedAt: number; version?: string
    baseContent?: string; attempted?: string; lastModified?: number
  }>(),
  storeState: {
    /** Per-vault layers — the shape the real store holds: one `Entries` map per vault. */
    layers: new Map<string, Map<string, { key: string; root: unknown; items: unknown[] }>>(),
    /** The flat views derived from `layers`, maintained by the setVaultLayer mock exactly as the store does. */
    items: [] as unknown[],
    roots: new Map<string, unknown>(),
    unreadableFiles: new Map<string, { path: string; problem: string; hint?: string }>(),
    /** vaultId → the keys that vault's last listing reported. The real store
     *  flattens these into one cross-vault Set; keeping them split here is what
     *  lets a test assert one vault's listing without unpicking the merge. */
    listedKeys: new Map<string, ReadonlySet<string>>(),
    /** The registered vault refs — what `getVaults` answers. Registration is
     *  not the same thing as being mounted: `writeTarget` tells them apart. */
    vaults: [] as Array<{ id: string; name: string; kind: string; retentionDays?: number }>,
    /** vaultId → the fields `setVaultSync` writes. */
    syncByVault: new Map<string, {
      dirtyCount: number; error: string | null; offline: boolean
      inProgress: boolean; lastSyncedAt: number | null; readOnly: boolean
      needsAttention: VaultAttention | null
    }>(),
  },
  // `warnWithDetails` records the *rendered* details string, not the thunk, so
  // a test can assert on what the toast's "Copy details" action would hand the
  // user without reaching into sonner.
  notifyFns: {
    notify: vi.fn(), warn: vi.fn(), notifyError: vi.fn(),
    warnWithDetails: vi.fn((_msg: string, details: () => string) => { details() }),
  },
  // The round-trip guard is the only part of @/model stubbed here: it is
  // expected never to fire on a real file (see roundTripCheck.ts), so the tests
  // for its *scheduling* need to drive its verdict directly. Everything else in
  // @/model stays real — reconcile leans on the genuine parse/collapse.
  roundTripLossMock: vi.fn<(path: string, content: string, parsed: unknown) => string[]>(() => []),
}))

/** The FakeBackend's vault id — the one every fixture below belongs to. */
const VAULT = 'fake-vault'
/** `entryKey(VAULT, slug)` — the identity the store is keyed by. */
const K = (slug: string): EntryKey => entryKey(VAULT, slug)
/** A complete root for `slug`, including the runtime provenance a parse supplies. */
const rootFor = (slug: string, meta: { title: string; tags: string[]; items: string[] }) =>
  ({ ...meta, vaultId: VAULT, fileSlug: slug })

function vp(vaultId: string, path: string): string {
  return `${vaultId}::${path}`
}

vi.mock('@/storage/cache/files', () => {
  return {
    recordLocalEdit: vi.fn(async (vaultId: string, path: string, content: string) => {
      const key = vp(vaultId, path)
      const existing = cacheStore.get(key)
      if (existing && existing.content === content) return
      cacheStore.set(key, {
        vaultPath: key, vaultId, path, content, status: 'dirty', updatedAt: Date.now(),
        version: existing?.version,
        baseContent: existing?.status === 'clean' ? existing.content : existing?.baseContent,
        attempted: existing?.attempted,
      })
    }),
    setResolvedClean: vi.fn(async (vaultId: string, path: string, content: string, version?: string) => {
      const key = vp(vaultId, path)
      cacheStore.set(key, { vaultPath: key, vaultId, path, content, status: 'clean', updatedAt: Date.now(), version })
    }),
    markPushing: vi.fn(async (vaultId: string, path: string, content: string) => {
      const existing = cacheStore.get(vp(vaultId, path))
      if (existing) cacheStore.set(existing.vaultPath, { ...existing, attempted: content })
    }),
    markPushed: vi.fn(async (vaultId: string, path: string, pushedContent: string, version?: string) => {
      const key = vp(vaultId, path)
      const existing = cacheStore.get(key)
      if (existing && existing.content !== pushedContent) {
        cacheStore.set(key, { ...existing, version, updatedAt: Date.now(), baseContent: pushedContent, attempted: undefined })
        return
      }
      cacheStore.set(key, { vaultPath: key, vaultId, path, content: pushedContent, status: 'clean', updatedAt: Date.now(), version })
    }),
    markMerged: vi.fn(async (vaultId: string, path: string, mergedFrom: string, mergedContent: string, version?: string) => {
      const key = vp(vaultId, path)
      const existing = cacheStore.get(key)
      if (existing && existing.content !== mergedFrom) {
        cacheStore.set(key, { ...existing, version, updatedAt: Date.now(), baseContent: mergedContent, attempted: undefined })
        return
      }
      cacheStore.set(key, { vaultPath: key, vaultId, path, content: mergedContent, status: 'clean', updatedAt: Date.now(), version })
    }),
    applyRemoteBatch: vi.fn(async (vaultId: string, records: Array<{ path: string; content: string; version?: string }>) => {
      const written: string[] = []
      for (const r of records) {
        const key = vp(vaultId, r.path)
        const existing = cacheStore.get(key)
        if (existing && existing.status !== 'clean') continue
        cacheStore.set(key, { vaultPath: key, vaultId, path: r.path, content: r.content, status: 'clean', updatedAt: Date.now(), version: r.version })
        written.push(r.path)
      }
      return written
    }),
    cacheLoadAll: vi.fn(async (vaultId: string) => {
      return Array.from(cacheStore.values()).filter(r => r.vaultId === vaultId)
    }),
    cacheGetRecord: vi.fn(async (vaultId: string, path: string) => cacheStore.get(vp(vaultId, path))),
    confirmDeleted: vi.fn(async (vaultId: string, path: string) => {
      cacheStore.delete(vp(vaultId, path))
    }),
    cacheGetDirty: vi.fn(async (vaultId: string) => {
      return Array.from(cacheStore.values()).filter(r => r.vaultId === vaultId && r.status === 'dirty')
    }),
    recordLocalDelete: vi.fn(async (vaultId: string, path: string) => {
      const key = vp(vaultId, path)
      const existing = cacheStore.get(key)
      cacheStore.set(key, { vaultPath: key, vaultId, path, content: '', status: 'deleted', updatedAt: Date.now(), version: existing?.version })
    }),
    cacheGetTombstones: vi.fn(async (vaultId: string) => {
      return Array.from(cacheStore.values()).filter(r => r.vaultId === vaultId && r.status === 'deleted')
    }),
    cacheDirtyCount: vi.fn(async (vaultId: string) => {
      return Array.from(cacheStore.values()).filter(r => r.vaultId === vaultId && (r.status === 'dirty' || r.status === 'deleted')).length
    }),
    backfillLastModified: vi.fn(async (vaultId: string, dates: Map<string, number>) => {
      for (const [path, lastModified] of dates) {
        const key = vp(vaultId, path)
        const existing = cacheStore.get(key)
        if (existing && existing.status === 'clean') cacheStore.set(key, { ...existing, lastModified })
      }
    }),
  }
})

// The held-delete registry. Real in shape, in-memory in substance: these tests
// are about what pushDirty and settlePendingMoves *do* with a hold, and the
// Dexie round trip behind it has its own real-Dexie tests in cache.test.ts.
vi.mock('@/storage/cache/pendingMoves', async () => {
  const { keyToPath, keyVaultId } = await import('@/fileIO')
  return {
    pendingMovesLoad: vi.fn(async () => [...pendingMoves]),
    pendingMoveAdd: vi.fn(async (fromKey: EntryKey, toKey: EntryKey) => {
      const move = { id: `mv${pendingMoves.length}`, fromKey, toKey, startedAt: Date.now() }
      pendingMoves.push(move)
      return move
    }),
    pendingMoveDrop: vi.fn(async (id: string) => {
      const i = pendingMoves.findIndex(mv => mv.id === id)
      if (i >= 0) pendingMoves.splice(i, 1)
    }),
    heldDeletePaths: vi.fn(async (vaultId: string) => new Set(
      pendingMoves.filter(mv => keyVaultId(mv.fromKey) === vaultId).map(mv => keyToPath(mv.fromKey)),
    )),
  }
})

vi.mock('@/storeBridge', () => ({
  getVaultLayer: vi.fn((vaultId: string) => storeState.layers.get(vaultId) ?? new Map()),
  setVaultLayer: vi.fn((vaultId: string, data: Map<string, { key: string; root: unknown; items: unknown[] }>) => {
    storeState.layers.set(vaultId, data)
    // Re-derive exactly as the real store does, so assertions on the merged
    // view stay meaningful and a cross-vault leak in the merge would show up.
    const all = [...storeState.layers.values()].flatMap(layer => [...layer.values()])
    storeState.items = all.flatMap(entry => entry.items)
    storeState.roots = new Map(all.map(entry => [entry.key, entry.root]))
  }),
  setVaultSync: vi.fn((vaultId: string, patch: Record<string, unknown>) => {
    const prev = storeState.syncByVault.get(vaultId) ?? {
      dirtyCount: 0, error: null, offline: false, inProgress: false, lastSyncedAt: null, readOnly: false,
      needsAttention: null,
    }
    storeState.syncByVault.set(vaultId, { ...prev, ...patch })
  }),
  getUnreadableFiles: vi.fn(() => storeState.unreadableFiles),
  setUnreadableFiles: vi.fn((files: Map<string, { path: string; problem: string; hint?: string }>) => { storeState.unreadableFiles = files }),
  setVaultListedKeys: vi.fn((vaultId: string, keys: ReadonlySet<string>) => { storeState.listedKeys.set(vaultId, keys) }),
  setStoreState: vi.fn((partial: Partial<typeof storeState>) => { Object.assign(storeState, partial) }),
  getVaults: vi.fn(() => storeState.vaults),
}))

vi.mock('@/storage/notifications', () => notifyFns)

vi.mock('@/model', async (importActual) => ({
  ...await importActual<typeof MeridianModel>(),
  roundTripLoss: roundTripLossMock,
}))

// Imports of the module under test (and its non-mocked collaborators) must
// come after the vi.mock calls above.
import { reconcileWithBackend } from '@/storage/sync'
import { startCrossTabSync, isCrossTabSyncIdle } from '@/storage/crossTabSync'
import { onCacheChange } from '@/storage/cache/broadcast'
import { syncToBackend, autoSyncTick, flushPendingPush, syncOnActivate, scheduleAutoPush } from '@/storage/syncScheduler'
import { resetSyncBackoff, dropAllSyncState } from '@/storage/syncState'
import { writeEntityToCache, deleteFromBackend } from '@/storage/entityWrites'
import { parseFiles, parseVaultFiles, reportParseFailures } from '@/storage/parseReport'
import { mountBackend, unmountAllBackends } from '@/storage/backends'
import { syncJournalEvents, clearSyncJournal, syncJournalDump } from '@/storage/syncJournal'

/**
 * One vault's row in the mocked `syncByVault`. Defaults to the single vault
 * most of these tests use, so an assertion reads the same as it did when this
 * state was flat.
 */
function seedLayer(
  vaultId: string,
  items: unknown[],
  roots: Map<string, unknown> = new Map(),
): void {
  // Callers still describe a layer the flat way — it reads better at the call
  // site — so the grouping into `Entries` happens here, once.
  const layer = new Map<string, { key: string; root: unknown; items: unknown[] }>()
  const entryFor = (key: string): { key: string; root: unknown; items: unknown[] } => {
    let entry = layer.get(key)
    if (!entry) { entry = { key, root: undefined, items: [] }; layer.set(key, entry) }
    return entry
  }
  for (const item of items) entryFor((item as { entryKey: string }).entryKey).items.push(item)
  for (const [key, root] of roots) entryFor(key).root = root

  storeState.layers.set(vaultId, layer)
  const all = [...storeState.layers.values()].flatMap(l => [...l.values()])
  storeState.items = all.flatMap(entry => entry.items)
  storeState.roots = new Map(all.map(entry => [entry.key, entry.root]))
}

function syncOf(vaultId = 'fake-vault') {
  return storeState.syncByVault.get(vaultId) ?? {
    dirtyCount: 0, error: null as string | null, offline: false,
    inProgress: false, lastSyncedAt: null as number | null, readOnly: false,
    needsAttention: null as VaultAttention | null,
  }
}
import { recordLocalEdit, recordLocalDelete, cacheGetRecord } from '@/storage/cache/files'

// ── FakeBackend ──────────────────────────────────────────────────────────

type FakeFile = { content: string; version: string }

class FakeBackend implements StorageBackend {
  readonly id       = 'fake-vault'
  readonly name     = 'Fake'
  readonly kind: VaultKind = 'local'
  readonly readOnly = false
  readonly hasRemote = true
  refreshAuth?: () => Promise<boolean>
  readDates?:   (paths: string[]) => Promise<Map<string, number>>
  wasCommitted?: (path: string, content: string) => Promise<boolean>

  writeCallCount     = 0
  deleteCallCount    = 0
  statAllCallCount   = 0
  readFilesCallCount = 0
  readAllCallCount   = 0

  private _files = new Map<string, FakeFile>()
  private _versionCounter = 0
  private _writeErrorQueue:   Error[] = []
  private _writeReportsNoVersion = false
  private _writeFailPattern:  { pattern: RegExp; error: () => Error } | null = null
  private _afterNextReadFiles: (() => void) | null = null
  private _readFilesErrorQueue: Error[] = []
  private _deleteErrorQueue:  Error[] = []
  private _statAllErrorQueue: Error[] = []
  private _hidden = new Set<string>()
  private _pendingWriteGate: Promise<void> | null = null
  private _pendingReadFilesGate: Promise<void> | null = null

  seed(path: string, content: string, version: string): void {
    this._files.set(path, { content, version })
  }

  get(path: string): FakeFile | undefined { return this._files.get(path) }
  listPaths(): string[] { return Array.from(this._files.keys()) }

  queueWriteError(e: Error): void { this._writeErrorQueue.push(e) }

  /**
   * Make write() perform the write but report no new version token — which the
   * StorageBackend contract explicitly permits ("returns the new version token,
   * *if the backend can determine it*"), and which `diskWrite` really does when
   * its post-write re-stat throws.
   */
  writeReportsNoVersion(): void { this._writeReportsNoVersion = true }

  /** Fail every write whose path matches — used to simulate a network drop that
   *  lands specifically on the conflict-copy write, mid-resolution. */
  failWritesTo(pattern: RegExp, error: () => Error): void {
    this._writeFailPattern = { pattern, error }
  }

  /** Run `fn` once, immediately after the next readFiles() resolves — lets a
   *  test land a concurrent remote change inside a resolution's own window. */
  onNextReadFiles(fn: () => void): void { this._afterNextReadFiles = fn }
  /**
   * Fail the next readFiles() outright — a read that never reached the
   * backend. Deliberately a throw and not an empty result: a shipping backend
   * omits a path only when it is genuinely absent (#1062), so "I could not
   * find out" has no representation in the return value.
   */
  queueReadFilesError(e: Error): void { this._readFilesErrorQueue.push(e) }
  queueDeleteError(e: Error): void { this._deleteErrorQueue.push(e) }
  queueStatAllError(e: Error): void { this._statAllErrorQueue.push(e) }

  /** Simulates GitHub's eventually-consistent git-trees listing omitting a
   * file that genuinely exists on the backend — statAll() won't report it,
   * but readFiles()/get() still serve it, matching the real API's split
   * between the trees endpoint and the Contents API. */
  hideFromListing(path: string): void { this._hidden.add(path) }

  /** Holds the next write() call pending until the returned function is
   * called — simulates a slow network round trip so a test can land a
   * concurrent local edit while the push is still in flight. */
  blockNextWrite(): () => void {
    let release!: () => void
    this._pendingWriteGate = new Promise<void>(resolve => { release = resolve })
    return release
  }

  /** Holds the next readFiles() call pending — simulates the network read a
   * reconcile does between its cacheLoadAll snapshot and writing the fresh
   * content back clean, so a test can land a concurrent local edit in that
   * window. */
  blockNextReadFiles(): () => void {
    let release!: () => void
    this._pendingReadFilesGate = new Promise<void>(resolve => { release = resolve })
    return release
  }

  async statAll(): Promise<Map<string, string>> {
    this.statAllCallCount++
    if (this._statAllErrorQueue.length) throw this._statAllErrorQueue.shift()!
    const m = new Map<string, string>()
    for (const [p, f] of this._files) {
      if (this._hidden.has(p)) continue
      m.set(p, f.version)
    }
    return m
  }

  async readFiles(paths: string[]): Promise<RawFile[]> {
    this.readFilesCallCount++
    if (this._readFilesErrorQueue.length) throw this._readFilesErrorQueue.shift()!
    if (this._pendingReadFilesGate) {
      const gate = this._pendingReadFilesGate
      this._pendingReadFilesGate = null
      await gate
    }
    const result = paths.flatMap(p => {
      const f = this._files.get(p)
      return f ? [{ path: p, content: f.content, version: f.version }] : []
    })
    if (this._afterNextReadFiles) {
      const fn = this._afterNextReadFiles
      this._afterNextReadFiles = null
      fn()
    }
    return result
  }

  async readAll(): Promise<RawFile[]> {
    this.readAllCallCount++
    return Array.from(this._files.entries()).map(([p, f]) => ({ path: p, content: f.content, version: f.version }))
  }

  async write(path: string, content: string, expectedVersion?: string): Promise<string | undefined> {
    this.writeCallCount++
    if (this._writeErrorQueue.length) throw this._writeErrorQueue.shift()!
    if (this._writeFailPattern?.pattern.test(path)) throw this._writeFailPattern.error()
    if (this._pendingWriteGate) {
      const gate = this._pendingWriteGate
      this._pendingWriteGate = null
      await gate
    }
    const existing = this._files.get(path)
    if (expectedVersion !== undefined) {
      if (existing === undefined || existing.version !== expectedVersion) throw new ConflictError(path)
    } else if (existing !== undefined) {
      throw new ConflictError(path)
    }
    const newVersion = `v${++this._versionCounter}`
    this._files.set(path, { content, version: newVersion })
    return this._writeReportsNoVersion ? undefined : newVersion
  }

  async delete(path: string, expectedVersion?: string): Promise<void> {
    this.deleteCallCount++
    if (this._deleteErrorQueue.length) throw this._deleteErrorQueue.shift()!
    const existing = this._files.get(path)
    if (existing === undefined) return
    if (expectedVersion !== undefined && existing.version !== expectedVersion) throw new ConflictError(path)
    this._files.delete(path)
  }

  async ensurePermission(): Promise<PermissionState> { return 'granted' }
}

function seedDirty(vaultId: string, path: string, content: string, version: string | undefined): void {
  cacheStore.set(vp(vaultId, path), { vaultPath: vp(vaultId, path), vaultId, path, content, status: 'dirty', updatedAt: Date.now(), version })
}

/** A dirty record that also remembers the content its edit was made from — the
 *  precondition for a three-way merge (see `mergeFileContent`). */
function seedDirtyWithBase(vaultId: string, path: string, content: string, version: string | undefined, baseContent: string): void {
  cacheStore.set(vp(vaultId, path), { vaultPath: vp(vaultId, path), vaultId, path, content, status: 'dirty', updatedAt: Date.now(), version, baseContent })
}

/** A second FakeBackend under a different vault id. */
function otherBackend(id: string, kind: VaultKind = 'local'): FakeBackend {
  const backend = new FakeBackend()
  Object.defineProperty(backend, 'id',   { value: id })
  Object.defineProperty(backend, 'name', { value: id })
  Object.defineProperty(backend, 'kind', { value: kind })
  return backend
}

function seedTombstone(vaultId: string, path: string, version: string | undefined, baseContent?: string): void {
  cacheStore.set(vp(vaultId, path), { vaultPath: vp(vaultId, path), vaultId, path, content: '', status: 'deleted', updatedAt: Date.now(), version, baseContent })
}

function seedClean(vaultId: string, path: string, content: string, version: string | undefined, updatedAt: number): void {
  cacheStore.set(vp(vaultId, path), { vaultPath: vp(vaultId, path), vaultId, path, content, status: 'clean', updatedAt, version })
}

// autoSyncTick fires runSync fire-and-forget (`void runSync(...)`), so it
// doesn't return a promise callers can await. Flush a real macrotask so any
// pending microtasks from the in-flight runSync settle before we assert.
async function flush(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

beforeEach(() => {
  cacheStore.clear()
  pendingMoves.length = 0
  storeState.items = []
  storeState.roots = new Map()
  storeState.unreadableFiles = new Map()
  storeState.vaults = []
  storeState.listedKeys.clear()
  storeState.layers.clear()
  storeState.syncByVault.clear()
  notifyFns.notify.mockClear()
  notifyFns.warn.mockClear()
  notifyFns.warnWithDetails.mockClear()
  clearSyncJournal()
  notifyFns.notifyError.mockClear()
  roundTripLossMock.mockClear()
  roundTripLossMock.mockReturnValue([])
  unmountAllBackends()
  // Per-vault sync state is module-level and now survives a backend being
  // unmounted, so it has to be dropped explicitly — otherwise one test's
  // lastAttemptAt paces the next test's scheduler.
  dropAllSyncState()
  resetSyncBackoff()
})

// ── Write-conflict collision copy-out ───────────────────────────────────

// The incident this was built for: two people edit one note at the same time,
// one changing only frontmatter and the other only the body. Nothing is lost,
// so nothing should be copied out — and nothing should interrupt either of
// them. See `mergeFileContent` for the merge itself; these pin the wiring.

describe('pushDirty — a divergence on disjoint fields is merged, not copied', () => {
  const BASE   = '---\ntitle: Essensplan\n---\n'
  // The frontmatter side of the divergence is an ordinary field rather than a
  // structural one: `parseFiles` refuses a file whose `repeat:`/`date:` it
  // can't read (see model/__tests__/malformed-structural.test.ts), and the
  // merged result here is parsed back into the store, so a placeholder that is
  // itself malformed would make these assert the parse failure instead of the
  // merge. Nothing about the merge depends on which key it is.
  const LOCAL  = '---\ntitle: Essensplan\ntags: [dinner]\n---\n'
  const REMOTE = '---\ntitle: Essensplan\n---\n\nNudeln am Dienstag\n'

  it('keeps both changes at the original path, with no conflict copy and no toast', async () => {
    const backend = new FakeBackend()
    backend.seed('essensplan.md', BASE, 'sha1')
    mountBackend(backend)

    // The other device's body edit landed first; ours is still pending.
    await backend.write('essensplan.md', REMOTE, 'sha1')
    seedDirtyWithBase('fake-vault', 'essensplan.md', LOCAL, 'sha1', BASE)

    await syncToBackend()

    const merged = backend.get('essensplan.md')?.content ?? ''
    expect(merged).toContain('tags:')
    expect(merged).toContain('Nudeln am Dienstag')

    // No copy — the whole point.
    expect(backend.listPaths()).toEqual(['essensplan.md'])
    expect(notifyFns.warnWithDetails).not.toHaveBeenCalled()
    expect(notifyFns.warn).not.toHaveBeenCalled()

    // The record goes clean on the merged content, so the next cycle has
    // nothing left to push and cannot re-open the same conflict.
    const cached = cacheStore.get(vp('fake-vault', 'essensplan.md'))
    expect(cached?.status).toBe('clean')
    expect(cached?.content).toBe(merged)
    expect(syncOf().error).toBeNull()
  })

  it('puts the merged content in the store, not just the cache', async () => {
    // Same reason the conflict-copy path merges into the store directly: this
    // cycle's reconcile skips the paths it already resolved, so a store left
    // holding the pre-merge version would show the user their own edit with
    // the other side's missing until a later reconcile or a restart.
    const backend = new FakeBackend()
    backend.seed('essensplan.md', BASE, 'sha1')
    mountBackend(backend)
    await backend.write('essensplan.md', REMOTE, 'sha1')
    seedDirtyWithBase('fake-vault', 'essensplan.md', LOCAL, 'sha1', BASE)

    await syncToBackend()

    const root = storeState.roots.get(K('essensplan')) as { body?: string } | undefined
    expect(root?.body).toBe('Nudeln am Dienstag')
  })

  it('records the merge in the journal', async () => {
    const backend = new FakeBackend()
    backend.seed('essensplan.md', BASE, 'sha1')
    mountBackend(backend)
    await backend.write('essensplan.md', REMOTE, 'sha1')
    seedDirtyWithBase('fake-vault', 'essensplan.md', LOCAL, 'sha1', BASE)

    await syncToBackend()

    expect(syncJournalDump({ path: 'essensplan.md' })).toContain('collision-merged')
  })

  it('falls back to a conflict copy when the two sides overlap', async () => {
    const backend = new FakeBackend()
    backend.seed('essensplan.md', BASE, 'sha1')
    mountBackend(backend)
    // Both sides wrote a body: a genuine overlap, which must still be preserved
    // on both sides rather than merged away.
    await backend.write('essensplan.md', '---\ntitle: Essensplan\n---\n\nTheirs\n', 'sha1')
    seedDirtyWithBase('fake-vault', 'essensplan.md', '---\ntitle: Essensplan\n---\n\nMine\n', 'sha1', BASE)

    await syncToBackend()

    const copyPath = backend.listPaths().find(p => p !== 'essensplan.md')
    expect(copyPath).toBeDefined()
    expect(backend.get(copyPath!)?.content).toContain('Mine')
    expect(backend.get('essensplan.md')?.content).toContain('Theirs')
    expect(notifyFns.warnWithDetails).toHaveBeenCalledTimes(1)
  })

  it('copies out rather than merging when the record has no ancestor to merge against', async () => {
    // A dirty row written before `baseContent` existed. Guessing an ancestor
    // here would silently drop one side; the copy is the honest answer.
    const backend = new FakeBackend()
    backend.seed('essensplan.md', BASE, 'sha1')
    mountBackend(backend)
    await backend.write('essensplan.md', REMOTE, 'sha1')
    seedDirty('fake-vault', 'essensplan.md', LOCAL, 'sha1')

    await syncToBackend()

    expect(backend.listPaths().find(p => p !== 'essensplan.md')).toBeDefined()
  })

  it('copies out when a third writer moves the path between the read and the merge write', async () => {
    // The merge conditions its write on the version it just read. A writer
    // landing inside that window makes the CAS fail, and the merge does not
    // loop: the copy is the outcome that cannot lose anything.
    const backend = new FakeBackend()
    backend.seed('essensplan.md', BASE, 'sha1')
    mountBackend(backend)
    await backend.write('essensplan.md', REMOTE, 'sha1')
    seedDirtyWithBase('fake-vault', 'essensplan.md', LOCAL, 'sha1', BASE)

    const landThirdWriter = (): void => {
      backend.seed('essensplan.md', '---\ntitle: Essensplan\n---\n\nA third version\n', 'sha9')
    }
    // resolveCollision retries its diagnostic read once when it disagrees with
    // both spurious checks (see POST_CONFLICT_READ_RETRY_MS) before attempting
    // the merge write. That first retry still has to see REMOTE/sha1 — the
    // divergence this test is about — so land the third writer's change right
    // before the merge write instead, one read later than before.
    backend.onNextReadFiles(() => backend.onNextReadFiles(landThirdWriter))

    await syncToBackend()

    const copyPath = backend.listPaths().find(p => p !== 'essensplan.md')
    expect(copyPath).toBeDefined()
    expect(backend.get(copyPath!)?.content).toBe(LOCAL)
  })
})

describe('pushDirty — our push landed but its response was lost, and the remote moved on', () => {
  // The dm.md incident: a push committed while the app was suspended, so the
  // record stayed dirty against the version before it; another device then
  // edited the same field on top. Against that stale base both sides changed
  // `items` — a conflict copy of content the remote already contains.
  const BASE   = '---\ntitle: Einkauf\nitems:\n  - "[ ] Milch"\n---\n'
  const LOCAL  = '---\ntitle: Einkauf\nitems:\n  - "[ ] Milch"\n  - "[ ] Brot"\n---\n'
  const REMOTE = '---\ntitle: Einkauf\nitems:\n  - "[x] Milch"\n  - "[x] Brot"\n---\n'

  function setup(landed: boolean) {
    const backend = new FakeBackend()
    backend.seed('einkauf.md', BASE, 'sha1')
    mountBackend(backend)
    backend.seed('einkauf.md', REMOTE, 'sha3')
    backend.wasCommitted = (_path, content) => Promise.resolve(landed && content === LOCAL)
    seedDirtyWithBase('fake-vault', 'einkauf.md', LOCAL, 'sha1', BASE)
    return backend
  }

  it('adopts the remote, with no conflict copy and no toast', async () => {
    const backend = setup(true)

    await syncToBackend()

    expect(backend.listPaths()).toEqual(['einkauf.md'])
    expect(backend.get('einkauf.md')?.content).toBe(REMOTE)
    expect(notifyFns.warnWithDetails).not.toHaveBeenCalled()
    const cached = cacheStore.get(vp('fake-vault', 'einkauf.md'))
    expect(cached?.status).toBe('clean')
    expect(cached?.content).toBe(REMOTE)
    expect(cached?.version).toBe('sha3')
    expect(syncJournalDump({ path: 'einkauf.md' })).toContain('collision-superseded')
  })

  it('still copies out when our content never landed', async () => {
    const backend = setup(false)

    await syncToBackend()

    const copyPath = backend.listPaths().find(p => p !== 'einkauf.md')
    expect(backend.get(copyPath!)?.content).toBe(LOCAL)
  })
})

describe('pushDirty — write-conflict collision', () => {
  it('pulls the fresh remote copy, writes local content to a timestamped conflict copy, and warns', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote v1', 'sha1')
    mountBackend(backend)

    // Local dirty edit derived from base 'sha1', but the backend has since
    // diverged (simulates another device pushing 'remote v2' first).
    await backend.write('task.md', 'remote v2', 'sha1')
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    await syncToBackend()

    const paths = backend.listPaths()
    expect(paths).toContain('task.md')
    expect(backend.get('task.md')?.content).toBe('remote v2')

    const copyPath = paths.find(p => p !== 'task.md' && /^task_\d{8}-\d{6}\.md$/.test(p))
    expect(copyPath).toBeDefined()
    expect(backend.get(copyPath!)?.content).toBe('local edit')

    // Cache reflects both paths as clean (no more dirty edit lost or left dangling).
    expect(cacheStore.get(vp('fake-vault', 'task.md'))?.status).toBe('clean')
    expect(cacheStore.get(vp('fake-vault', 'task.md'))?.content).toBe('remote v2')
    expect(cacheStore.get(vp('fake-vault', copyPath!))?.status).toBe('clean')

    // Both the reverted original and the new conflict copy must be visible in
    // the store immediately — not just the cache — since a same-cycle
    // reconcile deliberately skips paths this cycle already resolved (see
    // planReconcile's skipPaths) and would otherwise leave them invisible
    // until a later reconcile or a full restart re-hydrate.
    const taskRoot = storeState.roots.get(K('task')) as { body?: string } | undefined
    expect(taskRoot?.body).toBe('remote v2')
    const copySlug = copyPath!.replace(/\.md$/, '')
    const copyRoot = storeState.roots.get(K(copySlug)) as { body?: string } | undefined
    expect(copyRoot?.body).toBe('local edit')

    expect(notifyFns.warnWithDetails).toHaveBeenCalledTimes(1)
    expect(notifyFns.warnWithDetails.mock.calls[0]![0]).toContain('task.md')

    // The collision doesn't surface as a sync failure — it's a handled outcome.
    expect(syncOf().error).toBeNull()
  })

  // Data-integrity survey, finding #1. resolveCollision used to revert the dirty
  // cache record to the remote copy BEFORE writing the local content anywhere,
  // so a failure in between left the edit in neither place — while the UI
  // reported "changes are saved locally and will sync when you reconnect".
  it('keeps the local edit recoverable when the conflict-copy write fails mid-resolution', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote v1', 'sha1')
    mountBackend(backend)
    await backend.write('task.md', 'REMOTE v2', 'sha1')          // another device pushed first
    seedDirty('fake-vault', 'task.md', 'MY LOCAL EDIT', 'sha1')
    // The network drops precisely on the conflict-copy write.
    backend.failWritesTo(/^task_\d/, () => new TransientSyncError('Failed to fetch'))

    await syncToBackend()

    // The edit must survive somewhere: either copied out, or still dirty for
    // the next cycle. What must never happen is neither.
    const copy = backend.listPaths().find(p => p !== 'task.md')
    const cached = cacheStore.get(vp('fake-vault', 'task.md'))
    const survived = copy ? backend.get(copy)!.content : cached?.content
    expect(survived).toBe('MY LOCAL EDIT')
    // Specifically: the record stays dirty, so the next sync retries it.
    expect(cached?.status).toBe('dirty')
  })

  // Two collisions on one path inside the same second used to generate the same
  // conflict-copy name twice; the second write hit an existing file and the
  // ConflictError escaped resolveCollision, surfacing as an actionable sync
  // failure rather than being handled.
  it('finds a free name when two conflicts on one path land in the same second', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 6, 31, 8, 0, 0).getTime())
    try {
      backend.seed('a.md', 'r1', 'sha1')
      await backend.write('a.md', 'R2', 'sha1')
      seedDirty('fake-vault', 'a.md', 'local one', 'sha1')
      await syncToBackend()

      // Second conflict on the same path, same wall-clock second.
      await backend.write('a.md', 'R3', backend.get('a.md')!.version)
      seedDirty('fake-vault', 'a.md', 'local two', 'stale')
      await syncToBackend()
    } finally {
      vi.useRealTimers()
    }

    const copies = backend.listPaths().filter(p => p !== 'a.md')
    expect(copies).toHaveLength(2)
    expect(copies.map(p => backend.get(p)!.content).sort()).toEqual(['local one', 'local two'])
    expect(syncOf().error).toBeNull()
  })
})

// ── Remote-deleted file with a pending local edit ────────────────────────
//
// An edit beats a delete — the same rule the tombstone branch below applies
// from the other side. The local content is restored at its ORIGINAL path
// rather than landing in a conflict copy: a copy would orphan every wikilink
// pointing at this slug, and re-deleting is one gesture where finding a stray
// copy and renaming it back is several.

describe('pushDirty — the file was deleted remotely while a local edit was pending', () => {
  it('restores the local content at its original path and tells the user', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    // The file existed (base version sha1) but another device deleted it.
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    await syncToBackend()

    expect(backend.get('task.md')?.content).toBe('local edit')
    // No conflict copy — the path itself is kept.
    expect(backend.listPaths()).toEqual(['task.md'])
    const cached = cacheStore.get(vp('fake-vault', 'task.md'))
    expect(cached?.status).toBe('clean')
    expect(cached?.version).toBeDefined()   // a real token, so the next edit CASes correctly
    expect(notifyFns.warn).toHaveBeenCalledTimes(1)
    expect(notifyFns.warn.mock.calls[0]![0]).toContain('deleted on another device')
    expect(syncOf().error).toBeNull()
  })

  it('converges — repeated syncs do not pile up conflict copies', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    vi.useFakeTimers({ toFake: ['Date'] })
    let now = new Date(2026, 6, 31, 8, 0, 0).getTime()
    try {
      for (let i = 0; i < 4; i++) {
        vi.setSystemTime(now)
        await syncToBackend()
        now += 61_000   // one autoSyncTick apart
      }
    } finally {
      vi.useRealTimers()
    }

    // Previously: one new conflict copy per tick, forever, with task.md stuck dirty.
    expect(backend.listPaths()).toEqual(['task.md'])
    expect(cacheStore.get(vp('fake-vault', 'task.md'))?.status).toBe('clean')
    expect(notifyFns.warn).toHaveBeenCalledTimes(1)
  })

  it('falls back to a conflict copy if the path is re-created mid-resolution', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')
    // readFiles reports the path as gone, but a create lands before ours does —
    // the recreate must not clobber it.
    backend.onNextReadFiles(() => { backend.seed('task.md', 'RECREATED REMOTELY', 'sha9') })

    await syncToBackend()

    expect(backend.get('task.md')?.content).toBe('RECREATED REMOTELY')
    const copy = backend.listPaths().find(p => p !== 'task.md')
    expect(copy).toBeDefined()
    expect(backend.get(copy!)?.content).toBe('local edit')
  })
})

// ── Spurious conflicts: a refused write with nothing actually diverged ──
//
// Every case here has exactly one writer — this app, this device. A conflict
// copy in any of them is a duplicate entry conjured out of nothing, which is
// what the user sees: "a conflict warning and a resulting duplicate", with
// nobody else involved.

describe('pushDirty — a refused write that did not actually diverge', () => {
  it('adopts the backend version when the backend already holds exactly our content', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    // The write landed, but the response never came back as success — GitHub's
    // Contents API answers 409 when it cannot fast-forward the branch ref
    // behind a commit pushed moments earlier, which is routine when one user
    // action writes two files and then edits one again. Our base version is
    // stale precisely because our own earlier write is what moved it.
    backend.seed('task.md', 'local edit', 'sha2')
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    await syncToBackend()

    // No conflict copy anywhere — not on the backend, not in the cache, not in
    // the store (which is where the user would see the duplicate).
    expect(backend.listPaths()).toEqual(['task.md'])
    const cached = cacheStore.get(vp('fake-vault', 'task.md'))
    expect(cached?.status).toBe('clean')
    expect(cached?.version).toBe('sha2')
    expect(notifyFns.warnWithDetails).not.toHaveBeenCalled()
    expect(notifyFns.warn).not.toHaveBeenCalled()
    expect(syncOf().error).toBeNull()
  })

  it('retries once when the backend is still at the version the write was conditioned on', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote v1', 'sha1')
    mountBackend(backend)
    // A refusal that carries no divergence at all: the precondition we sent is
    // still exactly what the backend holds, so no second writer can exist.
    backend.queueWriteError(new ConflictError('task.md', { status: 409, reason: 'is at 0000 but expected 1111' }))
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    await syncToBackend()

    expect(backend.listPaths()).toEqual(['task.md'])
    expect(backend.get('task.md')?.content).toBe('local edit')
    const cached = cacheStore.get(vp('fake-vault', 'task.md'))
    expect(cached?.status).toBe('clean')
    expect(cached?.content).toBe('local edit')
    expect(cached?.version).toBe(backend.get('task.md')?.version)
    expect(notifyFns.warnWithDetails).not.toHaveBeenCalled()
    expect(syncOf().error).toBeNull()
  })

  it('retries the post-conflict read once when it looks staler than our own already-confirmed write', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const backend = new FakeBackend()
      mountBackend(backend)
      // The push this test exercises is itself the *second* of two rapid
      // pushes to the same path — sha1 is the version a prior push in this
      // same cycle already confirmed via its own write response (see
      // markPushed). A read reporting anything else, right after a 409, is
      // not evidence of a second writer: it can only be the read replica
      // GitHub's Contents API serves, lagging behind a ref update it has
      // already accepted.
      backend.seed('task.md', 'stale — predates our own prior push', 'sha0')
      backend.queueWriteError(new ConflictError('task.md', { status: 409, reason: 'is at sha0 but expected sha1' }))
      // Once the stale read above is served, the backend "catches up" — the
      // retry's read finds our own content already landed.
      backend.onNextReadFiles(() => backend.seed('task.md', 'local edit', 'sha1'))
      seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

      const synced = syncToBackend()
      await vi.advanceTimersByTimeAsync(500)
      await synced

      // Settled as spurious, not copied out: no second file, no toast.
      expect(backend.listPaths()).toEqual(['task.md'])
      expect(backend.readFilesCallCount).toBe(2)
      const cached = cacheStore.get(vp('fake-vault', 'task.md'))
      expect(cached?.status).toBe('clean')
      expect(cached?.version).toBe('sha1')
      expect(notifyFns.warnWithDetails).not.toHaveBeenCalled()
      expect(notifyFns.warn).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves a journal trail naming the layer each step happened in', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote v1', 'sha1')
    mountBackend(backend)
    await backend.write('task.md', 'remote v2', 'sha1')
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')
    clearSyncJournal()

    await syncToBackend()

    const kinds = syncJournalEvents({ path: 'task.md' }).map(e => e.kind)
    // The chain a conflict investigation has to walk, in order: what went out,
    // that the backend refused it, and which resolution branch that led to.
    expect(kinds).toEqual(['push', 'push-conflict', 'collision-copied'])

    const copied = syncJournalEvents({ path: 'task.md' }).find(e => e.kind === 'collision-copied')!
    expect(copied.backend).toBe('local')
    // Both version tokens, and the fingerprints that say whether the two sides
    // actually differ — the facts that make a spurious conflict falsifiable.
    expect(copied.detail?.expected).toBe('sha1')
    expect(copied.detail?.actual).not.toBe('sha1')
    expect(copied.detail?.localHash).not.toBe(copied.detail?.remoteHash)
  })

  it('still copies out when a second refusal shows the remote genuinely moved', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote v1', 'sha1')
    mountBackend(backend)
    // First write refused with the base version still intact, so the retry
    // fires — and loses, because a real remote edit lands in between.
    backend.queueWriteError(new ConflictError('task.md'))
    backend.onNextReadFiles(() => { backend.seed('task.md', 'remote v2', 'sha9') })
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    await syncToBackend()

    expect(backend.get('task.md')?.content).toBe('remote v2')
    const copy = backend.listPaths().find(p => p !== 'task.md')
    expect(copy).toBeDefined()
    expect(backend.get(copy!)?.content).toBe('local edit')
    expect(notifyFns.warnWithDetails).toHaveBeenCalledTimes(1)
  })

  it('records the version by re-reading when the backend cannot report one, so the next push is not a false create', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    backend.writeReportsNoVersion()
    // A brand-new file: no base version, so this push goes out as a create.
    seedDirty('fake-vault', 'new.md', 'first', undefined)

    await syncToBackend()

    // Recording `undefined` here would make the next push a create too, and
    // "the path must be absent" is refused by every backend for a file that
    // plainly exists — a conflict, and a duplicate, entirely of our own making.
    const afterCreate = cacheStore.get(vp('fake-vault', 'new.md'))
    expect(afterCreate?.status).toBe('clean')
    expect(afterCreate?.version).toBe(backend.get('new.md')?.version)

    // The second edit of the same file — the step in the reported repro that
    // produced the conflict — must push cleanly.
    seedDirty('fake-vault', 'new.md', 'second', afterCreate?.version)
    await syncToBackend()

    expect(backend.listPaths()).toEqual(['new.md'])
    expect(backend.get('new.md')?.content).toBe('second')
    expect(notifyFns.warnWithDetails).not.toHaveBeenCalled()
  })

  // The other side of the repair read (#1062): it can fail, and a failure is
  // not an answer. Leaving the row dirty against its old base version costs
  // one extra round trip and reaches the right end state; stamping it clean
  // with no version is the #738 shape that manufactures a conflict copy out of
  // nothing on the next edit.
  it('leaves the record dirty when the repair read fails, and settles it on the next cycle', async () => {
    const backend = new FakeBackend()
    backend.seed('note.md', 'v1', 'sha1')
    mountBackend(backend)
    backend.writeReportsNoVersion()
    backend.queueReadFilesError(new TransientSyncError('Failed to fetch'))
    seedDirty('fake-vault', 'note.md', 'my edit', 'sha1')

    await syncToBackend()

    // The write itself landed — only its token was lost.
    expect(backend.get('note.md')?.content).toBe('my edit')
    const afterDrop = cacheStore.get(vp('fake-vault', 'note.md'))
    expect(afterDrop?.status).toBe('dirty')
    expect(afterDrop?.version).toBe('sha1')
    expect(syncOf().offline).toBe(true)

    // Next cycle: the stale CAS is refused, the remote is found already
    // holding exactly what we were pushing, and the row is stamped clean
    // against the token it really has — no conflict copy.
    await syncToBackend()

    const settled = cacheStore.get(vp('fake-vault', 'note.md'))
    expect(settled?.status).toBe('clean')
    expect(settled?.version).toBe(backend.get('note.md')?.version)
    expect(backend.listPaths()).toEqual(['note.md'])
    expect(notifyFns.warnWithDetails).not.toHaveBeenCalled()
  })
})

// ── Delete-conflict (tombstone) handling ────────────────────────────────

describe('pushDirty — delete-conflict tombstone handling', () => {
  it('drops the tombstone and keeps the remote edit instead of destroying it', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'original', 'sha1')
    mountBackend(backend)

    // A remote edit lands after the local delete was staged — the tombstone
    // still holds the stale base version 'sha1'.
    await backend.write('task.md', 'remote edit after delete staged', 'sha1')
    seedTombstone('fake-vault', 'task.md', 'sha1')

    await syncToBackend()

    // The remote file must survive, not be deleted.
    expect(backend.get('task.md')?.content).toBe('remote edit after delete staged')
    expect(notifyFns.warn).toHaveBeenCalledTimes(1)
    expect(notifyFns.warn.mock.calls[0]![0]).toContain('task.md')

    // hadCollision triggers a same-cycle reconcile that pulls the surviving
    // remote edit back into the cache as a clean record.
    const cached = cacheStore.get(vp('fake-vault', 'task.md'))
    expect(cached?.status).toBe('clean')
    expect(cached?.content).toBe('remote edit after delete staged')

    expect(syncOf().error).toBeNull()
  })

  it('is idempotent when the remote file is already gone', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedTombstone('fake-vault', 'gone.md', 'sha1')

    await syncToBackend()

    expect(backend.listPaths()).not.toContain('gone.md')
    expect(cacheStore.has(vp('fake-vault', 'gone.md'))).toBe(false)
    expect(notifyFns.warn).not.toHaveBeenCalled()
    expect(syncOf().error).toBeNull()
  })
})

// ── A tombstone with no base version (#1017) ────────────────────────────
//
// Two quite different histories produce one: a file that really is this
// device's own whose version token was lost mid-flight, and a draft that never
// synced onto a slug another device has since filled. A SHA cannot tell them
// apart — #827 fell back to a stale cache and #1017's fix to a fresh re-read,
// and both supplied one for *both* cases. The tombstone's last known backend
// content can, which is why `recordLocalDelete` now keeps it.

describe('pushDirty — a tombstone with no base version', () => {
  it('deletes when the path still holds what this device last knew was there', async () => {
    const backend = new FakeBackend()
    backend.seed('mine.md', 'my content', 'sha1')
    mountBackend(backend)
    // The version was lost (a write that reported no token and whose repair
    // read failed), but the content is still ours.
    seedTombstone('fake-vault', 'mine.md', undefined, 'my content')

    await syncToBackend()

    expect(backend.listPaths()).not.toContain('mine.md')
    expect(cacheStore.has(vp('fake-vault', 'mine.md'))).toBe(false)
    expect(notifyFns.warn).not.toHaveBeenCalled()
    expect(syncOf().error).toBeNull()
  })

  it('keeps a file this device has never seen, rather than destroying it', async () => {
    const backend = new FakeBackend()
    backend.seed('shared.md', "another device's note", 'sha1')
    mountBackend(backend)
    // A draft created and deleted between two syncs: no version, and no base
    // content either, because this device never pulled or pushed anything here.
    seedTombstone('fake-vault', 'shared.md', undefined, undefined)

    await syncToBackend()

    // The file survives...
    expect(backend.get('shared.md')?.content).toBe("another device's note")
    expect(notifyFns.warn).toHaveBeenCalledTimes(1)
    expect(notifyFns.warn.mock.calls[0]![0]).toContain('shared.md')
    // ...and the same-cycle reconcile pulls it in, so the tombstone is gone
    // rather than left to try again next cycle.
    const cached = cacheStore.get(vp('fake-vault', 'shared.md'))
    expect(cached?.status).toBe('clean')
    expect(cached?.content).toBe("another device's note")
    expect(syncOf().error).toBeNull()
  })

  it('keeps a file whose content moved on since this device last saw it', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'edited elsewhere', 'sha2')
    mountBackend(backend)
    // Ours once, but somebody has edited it since — an edit beats a delete,
    // the same rule the delete-conflict branch applies when a version exists.
    seedTombstone('fake-vault', 'task.md', undefined, 'what we last saw')

    await syncToBackend()

    expect(backend.get('task.md')?.content).toBe('edited elsewhere')
    expect(notifyFns.warn).toHaveBeenCalledTimes(1)
    expect(syncOf().error).toBeNull()
  })

  it('is still idempotent when the path is empty', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedTombstone('fake-vault', 'gone.md', undefined, 'once ours')

    await syncToBackend()

    expect(cacheStore.has(vp('fake-vault', 'gone.md'))).toBe(false)
    expect(notifyFns.warn).not.toHaveBeenCalled()
    expect(syncOf().error).toBeNull()
  })

  // #1062. The branch above reads an empty answer as "the path is empty", so
  // a read that failed must never produce one. It used to: `readFiles`
  // swallowed every per-path failure, the delete was confirmed against a file
  // that was really there, and the user's delete had silently not stuck.
  it('leaves the tombstone staged when the reread never reached the backend', async () => {
    const backend = new FakeBackend()
    backend.seed('plan.md', "another device's plan", 'sha1')
    mountBackend(backend)
    seedTombstone('fake-vault', 'plan.md', undefined, undefined)
    backend.queueReadFilesError(new TransientSyncError('Failed to fetch'))

    await syncToBackend()

    // Nothing was deleted, nothing was decided, and the tombstone is still
    // there for the next cycle to resolve against a read that works.
    expect(backend.get('plan.md')?.content).toBe("another device's plan")
    expect(backend.deleteCallCount).toBe(0)
    expect(cacheStore.get(vp('fake-vault', 'plan.md'))?.status).toBe('deleted')
    expect(syncOf().offline).toBe(true)
  })

  // The other half of #1062: the `absent` branch no longer suppresses the
  // same-cycle reconcile for its path. The reread is authoritative about the
  // instant it ran, but the listing is fetched after it — so when the two
  // disagree, the listing is the fresher answer and this cycle acts on it
  // instead of leaving the file unseen.
  it('pulls a file that lands at the path between the reread and the listing', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedTombstone('fake-vault', 'gone.md', undefined, 'once ours')
    backend.onNextReadFiles(() => { backend.seed('gone.md', 'theirs now', 'sha9') })

    await syncToBackend()

    const cached = cacheStore.get(vp('fake-vault', 'gone.md'))
    expect(cached?.status).toBe('clean')
    expect(cached?.content).toBe('theirs now')
    expect(syncOf().error).toBeNull()
  })
})

// ── Cross-vault move: the source delete waits for the target push ───────
//
// A move cannot be one transaction across two vaults and two remotes, so it is
// staged: the target's copy goes in first, the source's tombstone is staged but
// *held*, and only the target's own confirmed push releases it. What these pin
// is the property that buys — the entry is in exactly one remote at every
// point, never both (a duplicate that then diverges) and never neither.

describe('pushDirty — a held cross-vault delete', () => {
  const SOURCE = 'fake-vault'
  const TARGET = 'vault-b'
  const NOTE   = '---\ntitle: Note\n---\n'

  /** Both vaults mounted, the entry live in the source's remote, and a move staged. */
  function stageMove(): { source: FakeBackend; target: FakeBackend } {
    const source = new FakeBackend()
    const target = otherBackend(TARGET)
    source.seed('note.md', NOTE, 'sha1')
    mountBackend(source)
    mountBackend(target)
    // What moveEntityInCache leaves behind: the copy dirty in the target, the
    // tombstone staged in the source, and a hold tying the two together.
    seedDirty(TARGET, 'note.md', NOTE, undefined)
    seedTombstone(SOURCE, 'note.md', 'sha1')
    pendingMoves.push({ id: 'mv1', fromKey: entryKey(SOURCE, 'note'), toKey: entryKey(TARGET, 'note'), startedAt: Date.now() })
    return { source, target }
  }

  it('is not sent while the target vault still holds the copy only locally', async () => {
    const { source } = stageMove()

    await syncToBackend(SOURCE)

    // The one thing that must not happen: the source's remote copy deleted
    // while the only other copy is a dirty cache record on this device.
    expect(source.deleteCallCount).toBe(0)
    expect(source.get('note.md')?.content).toBe(NOTE)
    // Still staged locally, so the entry stays out of the source vault's UI,
    // and still held, so the next cycle asks the same question again.
    expect(cacheStore.get(vp(SOURCE, 'note.md'))?.status).toBe('deleted')
    expect(pendingMoves).toHaveLength(1)
  })

  it('goes out once the target vault\'s own push confirms the copy', async () => {
    const { source, target } = stageMove()

    await syncToBackend(TARGET)

    // The target's remote now has it, so the hold is released…
    expect(target.get('note.md')?.content).toBe(NOTE)
    expect(pendingMoves).toEqual([])
    expect(source.deleteCallCount).toBe(0)

    // …and the source's next cycle sends the delete it was sitting on.
    await syncToBackend(SOURCE)

    expect(source.listPaths()).not.toContain('note.md')
    expect(cacheStore.has(vp(SOURCE, 'note.md'))).toBe(false)
  })

  it('asks for the released vault\'s push itself, rather than waiting for its next scheduled cycle', async () => {
    // How the request travels is the thing under test. `releaseMove` used to
    // call `scheduleAutoPush` directly — the single import that made
    // sync.ts ↔ syncScheduler.ts a cycle. It now reports the freed vault back
    // through `SyncCycleResult.releasedVaults` and the scheduler's `runCycle`
    // acts on it, which has to leave the observable behaviour untouched: the
    // source's held delete goes out on its own 1s debounce, not whenever the
    // source vault next happens to fall due.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { source } = stageMove()

      await syncToBackend(TARGET)
      expect(pendingMoves).toEqual([])
      expect(source.deleteCallCount).toBe(0) // nothing sent yet — the debounce is still pending

      await vi.advanceTimersByTimeAsync(1000)

      expect(source.listPaths()).not.toContain('note.md')
      expect(cacheStore.has(vp(SOURCE, 'note.md'))).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('is released by any vault\'s cycle when the confirming push landed before a reload', async () => {
    // The tab went away between markPushed and the release. The target's
    // record is clean, so no future push will ever confirm it again — the
    // question has to be asked of the record, not of a push result.
    const { source, target } = stageMove()
    seedClean(TARGET, 'note.md', NOTE, 'sha1', Date.now())
    target.seed('note.md', NOTE, 'sha1')

    await syncToBackend(SOURCE)

    expect(pendingMoves).toEqual([])
    // Released mid-cycle, after this vault's own push had already run, so the
    // delete goes out on the next one rather than this one.
    await syncToBackend(SOURCE)
    expect(source.listPaths()).not.toContain('note.md')
  })

  it('counts a delete at the target as confirmation, not as a reason to restore', async () => {
    // The user deleted the moved entry at its new home before the move
    // settled. Abandoning here would resurrect it in the source vault —
    // undoing a deliberate delete.
    stageMove()
    seedTombstone(TARGET, 'note.md', 'sha-b')

    await syncToBackend(SOURCE)

    expect(pendingMoves).toEqual([])
    expect(notifyFns.warn).not.toHaveBeenCalled()
  })

  it('abandons the move and puts the entry back when nothing reached the target', async () => {
    const { source } = stageMove()
    // The target's copy never became durable (its cache row is gone — e.g. the
    // vault was removed, or the write never landed).
    cacheStore.delete(vp(TARGET, 'note.md'))

    await syncToBackend(SOURCE)

    // The source's remote copy is untouched and the tombstone is gone entirely
    // — not pushed, not left behind. Removing the row is what lets the next
    // reconcile see the file as new and pull it back into the store, which the
    // move had already re-keyed into the target vault.
    expect(source.deleteCallCount).toBe(0)
    expect(source.get('note.md')?.content).toBe(NOTE)
    expect(cacheStore.has(vp(SOURCE, 'note.md'))).toBe(false)
    expect(pendingMoves).toEqual([])
    expect(notifyFns.warn).toHaveBeenCalledTimes(1)
    expect(notifyFns.warn.mock.calls[0]![0]).toContain('note')

    await syncToBackend(SOURCE)

    expect(cacheStore.get(vp(SOURCE, 'note.md'))).toMatchObject({ status: 'clean', content: NOTE })
  })

  it('leaves an unheld tombstone in the same vault alone', async () => {
    // The hold is per path, not per vault: an ordinary delete staged next to a
    // held one must not be delayed by it.
    const { source } = stageMove()
    source.seed('unrelated.md', NOTE, 'sha2')
    seedTombstone(SOURCE, 'unrelated.md', 'sha2')

    await syncToBackend(SOURCE)

    expect(source.listPaths()).not.toContain('unrelated.md')
    expect(source.get('note.md')?.content).toBe(NOTE)
  })

  it('journals both outcomes under the move\'s correlation id', async () => {
    stageMove()

    await syncToBackend(TARGET)

    const released = syncJournalEvents().filter(e => e.kind === 'move-released')
    expect(released).toHaveLength(1)
    expect(released[0]).toMatchObject({ vaultId: SOURCE, path: 'note.md', detail: { note: 'mv1' } })
  })
})

// ── Post-push clean write must not clobber a concurrent edit ────────────
//
// pushDirty captures a dirty record's content before awaiting backend.write()
// — a real network round trip. If another edit to that same path lands
// during the wait, the post-push write must not silently discard it (or
// resurrect it as clean) just because the push that started earlier
// finishes later. See markPushed's doc comment in cache/files.ts.

describe('pushDirty — post-push write does not clobber a concurrent edit', () => {
  it('keeps an edit that lands while the push is still in flight', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'original', 'sha1')
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'C1', 'sha1')

    const release = backend.blockNextWrite()
    const syncPromise = syncToBackend()
    await flush() // let pushDirty capture its dirty/tombstone snapshots and reach the blocked write

    // Lands while backend.write('task.md', 'C1', ...) is still pending.
    await recordLocalEdit('fake-vault', 'task.md', 'C2')
    release()
    await syncPromise

    const cached = cacheStore.get(vp('fake-vault', 'task.md'))
    expect(cached?.content).toBe('C2')
    expect(cached?.status).toBe('dirty')
    // The base version still advances, so the next push CASes against what
    // was actually written to the backend.
    expect(cached?.version).toBe('v1')
  })

  it('keeps a tombstone staged while the push is still in flight, with the fresh version', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'original', 'sha1')
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'C1', 'sha1')

    const release = backend.blockNextWrite()
    const syncPromise = syncToBackend()
    await flush() // let pushDirty capture its dirty/tombstone snapshots and reach the blocked write

    // The file is deleted locally while the earlier edit's push is in flight —
    // after pushDirty already captured its (empty) tombstone snapshot, so this
    // tombstone is NOT swept into the same pushDirty call's tombstone loop.
    await recordLocalDelete('fake-vault', 'task.md')
    release()
    await syncPromise

    const cached = cacheStore.get(vp('fake-vault', 'task.md'))
    expect(cached?.status).toBe('deleted')
    expect(cached?.content).toBe('')
    expect(cached?.version).toBe('v1')
  })
})

// ── Auth-retry-after-401 ─────────────────────────────────────────────────

describe('runSync — auth retry after 401', () => {
  it('retries once via backend.refreshAuth() and succeeds on the retry', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote', 'sha1')
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    const refreshAuth = vi.fn().mockResolvedValue(true)
    backend.refreshAuth = refreshAuth
    backend.queueWriteError(new AuthSyncError('401 unauthorized'))

    await syncToBackend()

    expect(refreshAuth).toHaveBeenCalledTimes(1)
    expect(backend.writeCallCount).toBe(2) // failed attempt + retry
    expect(backend.get('task.md')?.content).toBe('local edit')
    expect(cacheStore.get(vp('fake-vault', 'task.md'))?.status).toBe('clean')
    expect(syncOf().error).toBeNull()
    expect(syncOf().lastSyncedAt).not.toBeNull()
    expect(syncOf().needsAttention).toBeNull()
  })

  it('surfaces an actionable error when refreshAuth fails to recover', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote', 'sha1')
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    backend.refreshAuth = vi.fn().mockResolvedValue(false)
    backend.queueWriteError(new AuthSyncError('401 unauthorized'))

    await syncToBackend()

    expect(backend.refreshAuth).toHaveBeenCalledTimes(1)
    expect(backend.writeCallCount).toBe(1) // no retry attempted
    expect(syncOf().error).toBe('401 unauthorized')
    expect(syncOf().needsAttention).toEqual({ kind: 'reauth', message: '401 unauthorized' })
    expect(notifyFns.notifyError).toHaveBeenCalledTimes(1)
    // The dirty edit is preserved locally rather than lost.
    expect(cacheStore.get(vp('fake-vault', 'task.md'))?.status).toBe('dirty')
  })

  it('does not attempt a retry when the backend has no refreshAuth recovery path', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote', 'sha1')
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')

    backend.queueWriteError(new AuthSyncError('token revoked'))

    await syncToBackend()

    expect(backend.writeCallCount).toBe(1)
    expect(syncOf().error).toBe('token revoked')
    expect(syncOf().needsAttention).toEqual({ kind: 'reauth', message: 'token revoked' })
  })
})

// ── needsAttention by failure kind ────────────────────────────────────────
//
// AuthSyncError carries the FailureKind that produced it (see
// storage/failureKind.ts and mapGitHubError). runSync's job is only to
// translate that into the store's AttentionKind — 'auth' becomes 'reauth'
// since it names the fix, the other two pass through unchanged.

describe('runSync — needsAttention by AuthSyncError kind', () => {
  it('sets needsAttention: access when the App/user has lost repo access', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    backend.queueStatAllError(new AuthSyncError('Meridian no longer has write access — check the App\'s repository access on GitHub.', 'access'))

    await syncToBackend()

    expect(syncOf().needsAttention).toEqual({
      kind: 'access', message: 'Meridian no longer has write access — check the App\'s repository access on GitHub.',
    })
  })

  it('sets needsAttention: config when the repo or branch is gone', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    backend.queueStatAllError(new AuthSyncError("That repository or branch isn't reachable — it may have been renamed, deleted, or removed from the App.", 'config'))

    await syncToBackend()

    expect(syncOf().needsAttention).toEqual({
      kind: 'config', message: "That repository or branch isn't reachable — it may have been renamed, deleted, or removed from the App.",
    })
  })

  it('leaves needsAttention untouched for an actionable failure that is not an AuthSyncError', async () => {
    const backend = new FakeBackend()
    backend.seed('task.md', 'remote', 'sha1')
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'local edit', 'sha1')
    // Not wrapped as ConflictError (that's auto-resolved inside pushDirty and
    // never reaches this catch) — a generic actionable error that isn't
    // AuthSyncError is the case this guards: needsAttention is only ever
    // written for the three AuthSyncError kinds.
    backend.queueWriteError(Object.assign(new Error('validation failed'), { status: 422 }))

    await syncToBackend()

    expect(syncOf().error).not.toBeNull()
    expect(syncOf().needsAttention).toBeNull()
  })
})

describe('runSync — the dirty count after a cycle that fails partway', () => {
  it('re-counts what is still dirty, rather than keeping the pre-cycle number', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedDirty('fake-vault', 'a.md', 'one', undefined)
    seedDirty('fake-vault', 'b.md', 'two', undefined)
    const write = backend.write.bind(backend)
    let calls = 0
    backend.write = async (...args: Parameters<typeof write>) => {
      if (++calls === 2) throw new TransientSyncError('offline')
      return write(...args)
    }

    await syncToBackend()

    expect(syncOf().offline).toBe(true)
    await vi.waitFor(() => expect(syncOf().dirtyCount).toBe(1))
  })
})

// ── Backoff transitions ───────────────────────────────────────────────────

describe('runSync — exponential backoff on transient failures', () => {
  it('backs off after consecutive transient failures and gates autoSyncTick until it elapses, while manual sync always bypasses the gate', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)

    let now = 1_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    try {
      backend.queueStatAllError(new TransientSyncError('offline'))
      await syncToBackend() // failure #1 → backoff = 60_000ms
      expect(syncOf().offline).toBe(true)
      expect(backend.statAllCallCount).toBe(1)

      // Immediately after: still within the backoff window, autoSyncTick is gated.
      autoSyncTick()
      await flush()
      expect(backend.statAllCallCount).toBe(1)

      // Just short of the 60s window: still gated.
      now += 59_000
      autoSyncTick()
      await flush()
      expect(backend.statAllCallCount).toBe(1)

      // Past the 60s window: autoSyncTick attempts again and fails again,
      // doubling the backoff to 120_000ms.
      now += 2_000
      backend.queueStatAllError(new TransientSyncError('offline'))
      autoSyncTick()
      await flush()
      expect(backend.statAllCallCount).toBe(2)
      expect(syncOf().offline).toBe(true)

      // Manual sync bypasses the backoff gate immediately, even mid-window.
      now += 500
      await syncToBackend() // succeeds — no error queued this time
      expect(backend.statAllCallCount).toBe(3)
      expect(syncOf().offline).toBe(false)

      // A successful sync resets the backoff. The next tick is then paced only
      // by this vault kind's own minimum interval (local: 30s) rather than by
      // a backoff window that would have been 240s by now.
      now += 500
      autoSyncTick()
      await flush()
      expect(backend.statAllCallCount).toBe(3) // inside the 30s minimum

      now += 30_000
      backend.queueStatAllError(new TransientSyncError('offline'))
      autoSyncTick()
      await flush()
      expect(backend.statAllCallCount).toBe(4)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('caps backoff at 30 minutes after many consecutive failures', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)

    let now = 1_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    try {
      // Fail enough times in a row (manual sync bypasses the gate each time,
      // so we can drive consecutive failures without needing to wait out
      // each backoff window) to exceed the 30-minute cap.
      for (let i = 0; i < 6; i++) {
        backend.queueStatAllError(new TransientSyncError('offline'))
        await syncToBackend()
      }
      expect(syncOf().offline).toBe(true)

      // 6th failure: backoff = min(60_000 * 2^5, 1_800_000) = min(1_920_000, 1_800_000) = 1_800_000
      now += 1_800_000 - 1
      autoSyncTick()
      await flush()
      expect(backend.statAllCallCount).toBe(6) // still gated, one ms short

      now += 1
      autoSyncTick()
      await flush()
      expect(backend.statAllCallCount).toBe(7) // gate has now elapsed
    } finally {
      nowSpy.mockRestore()
    }
  })
})

// ── Grace window protects a just-pushed file from a stale listing ───────

describe('reconcileWithBackend — an eventually-consistent listing must not delete a just-pushed file', () => {
  it('keeps a just-pushed record the listing has not caught up to yet', async () => {
    const backend = new FakeBackend()
    backend.seed('new.md', 'content', 'v1')
    backend.hideFromListing('new.md') // simulates the trees API lagging behind the push

    let now = 1_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    try {
      seedClean('fake-vault', 'new.md', 'content', 'v1', now)
      storeState.roots.set(K('new'), rootFor('new', { title: 'New', tags: [], items: [] }))
      mountBackend(backend)

      now += 60_000 // one autoSyncTick interval later — well inside the 5-minute grace window
      await syncToBackend()

      expect(cacheStore.has(vp('fake-vault', 'new.md'))).toBe(true)
      expect(storeState.roots.has(K('new'))).toBe(true)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('still propagates a genuine remote delete (old updatedAt, absent from the backend)', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedClean('fake-vault', 'old.md', 'content', 'v1', 0) // written long ago, well outside the window
    storeState.roots.set(K('old'), rootFor('old', { title: 'Old', tags: [], items: [] }))

    await syncToBackend()

    expect(cacheStore.has(vp('fake-vault', 'old.md'))).toBe(false)
    expect(storeState.roots.has(K('old'))).toBe(false)
  })
})

// ── Large-reconcile routing (readAll vs. readFiles) ─────────────────────

describe('reconcileWithBackend — large changed sets route through readAll()', () => {
  it('uses readAll() instead of a per-file readFiles() fan-out above the threshold', async () => {
    const backend = new FakeBackend()
    // 51 remote-only files: none cached yet, so planReconcile marks all of them
    // "changed" — above LARGE_RECONCILE_THRESHOLD (50), this must route through
    // readAll() rather than reproducing a 51-request readFiles() fan-out.
    for (let i = 0; i < 51; i++) backend.seed(`note-${i}.md`, `content ${i}`, `sha${i}`)
    mountBackend(backend)

    await syncToBackend()

    expect(backend.readAllCallCount).toBe(1)
    expect(backend.readFilesCallCount).toBe(0)
    for (let i = 0; i < 51; i++) {
      const cached = cacheStore.get(vp('fake-vault', `note-${i}.md`))
      expect(cached?.content).toBe(`content ${i}`)
      expect(cached?.status).toBe('clean')
    }
  })

  it('still uses readFiles() for small changed sets at/below the threshold', async () => {
    const backend = new FakeBackend()
    backend.seed('note.md', 'content', 'sha1')
    mountBackend(backend)

    await syncToBackend()

    expect(backend.readFilesCallCount).toBe(1)
    expect(backend.readAllCallCount).toBe(0)
    expect(cacheStore.get(vp('fake-vault', 'note.md'))?.content).toBe('content')
  })
})

// ── Backfilling lastModified for rows reconcile otherwise never revisits ──
//
// A row whose content hasn't changed since it was cached is never in
// `changed`, so nothing else in reconcile ever looks at it again — a row
// cached before the age-backfill existed (or one a backend never set a date
// for) would stay "unknown age" forever otherwise. See backend.ts's
// `StorageBackend.readDates` and its call site below.

describe('reconcileWithBackend — backfilling lastModified for untouched rows', () => {
  it('asks the backend for dates on a retention-enabled vault and patches the missing rows', async () => {
    storeState.vaults = [{ id: 'fake-vault', name: 'Fake', kind: 'local', retentionDays: 30 }]
    const backend = new FakeBackend()
    backend.seed('old.md', 'content', 'v1')
    mountBackend(backend)
    seedClean('fake-vault', 'old.md', 'content', 'v1', Date.now()) // clean, same version → not "changed"; no lastModified set

    const readDates = vi.fn(async (paths: string[]) => new Map(paths.map(p => [p, 111])))
    backend.readDates = readDates

    await reconcileWithBackend(backend, 'fake-vault')

    expect(readDates).toHaveBeenCalledWith(['old.md'])
    expect(cacheStore.get(vp('fake-vault', 'old.md'))?.lastModified).toBe(111)
  })

  it('does not ask when the vault has no retentionDays set', async () => {
    storeState.vaults = [{ id: 'fake-vault', name: 'Fake', kind: 'local' }]
    const backend = new FakeBackend()
    backend.seed('old.md', 'content', 'v1')
    mountBackend(backend)
    seedClean('fake-vault', 'old.md', 'content', 'v1', Date.now())

    const readDates = vi.fn(async () => new Map<string, number>())
    backend.readDates = readDates

    await reconcileWithBackend(backend, 'fake-vault')

    expect(readDates).not.toHaveBeenCalled()
  })

  it('does not ask for a row that already has lastModified, or one the backend has no readDates for', async () => {
    storeState.vaults = [{ id: 'fake-vault', name: 'Fake', kind: 'local', retentionDays: 30 }]
    const backend = new FakeBackend() // no readDates implemented
    backend.seed('old.md', 'content', 'v1')
    backend.seed('known.md', 'content 2', 'v1')
    mountBackend(backend)
    seedClean('fake-vault', 'old.md', 'content', 'v1', Date.now())
    cacheStore.set(vp('fake-vault', 'known.md'), {
      vaultPath: vp('fake-vault', 'known.md'), vaultId: 'fake-vault', path: 'known.md',
      content: 'content 2', status: 'clean', updatedAt: Date.now(), version: 'v1', lastModified: 222,
    })

    await reconcileWithBackend(backend, 'fake-vault') // must not throw despite no readDates

    expect(cacheStore.get(vp('fake-vault', 'old.md'))?.lastModified).toBeUndefined()
    expect(cacheStore.get(vp('fake-vault', 'known.md'))?.lastModified).toBe(222)
  })

  it('does not ask for a path that changed this cycle — it gets a fresh stamp on its own', async () => {
    storeState.vaults = [{ id: 'fake-vault', name: 'Fake', kind: 'local', retentionDays: 30 }]
    const backend = new FakeBackend()
    backend.seed('changed.md', 'new content', 'v2')
    mountBackend(backend)
    seedClean('fake-vault', 'changed.md', 'old content', 'v1', Date.now()) // version drifted → "changed"

    const readDates = vi.fn(async () => new Map<string, number>())
    backend.readDates = readDates

    await reconcileWithBackend(backend, 'fake-vault')

    expect(readDates).not.toHaveBeenCalled()
    expect(cacheStore.get(vp('fake-vault', 'changed.md'))?.content).toBe('new content')
  })
})

// ── Bulk clean write must not clobber a concurrent edit ──────────────────
//
// reconcileWithBackend snapshots the cache (cacheLoadAll), decides what's
// changed, then awaits a real network read (readFiles/readAll) before
// writing the fresh content back clean. A local edit landing in that window
// must not be silently overwritten — same class of bug as PR 3's
// markPushed, just on the pull side and across a whole batch.

describe('reconcileWithBackend — a local edit landing mid-reconcile is not clobbered by the bulk clean write', () => {
  it('does not merge stale remote content over a local edit that lands between the cache snapshot and the write-back', async () => {
    const backend = new FakeBackend()
    backend.seed('note.md', 'remote v2', 'v2')
    mountBackend(backend)
    seedClean('fake-vault', 'note.md', 'remote v1', 'v1', Date.now()) // clean, version drifted → planReconcile marks it "changed"
    seedLayer('fake-vault', [], new Map([[K('note'), rootFor('note', { title: 'Local Edit', tags: [], items: [] })]]))

    const release = backend.blockNextReadFiles()
    const reconcilePromise = reconcileWithBackend(backend, 'fake-vault')
    await flush() // let reconcile capture its cacheLoadAll snapshot and reach the blocked readFiles call

    // Lands while backend.readFiles(['note.md']) is still pending — after
    // reconcile's cacheLoadAll snapshot but before it writes fresh content back.
    await recordLocalEdit('fake-vault', 'note.md', 'local edit')
    release()
    await reconcilePromise

    const cached = cacheStore.get(vp('fake-vault', 'note.md'))
    expect(cached?.status).toBe('dirty')
    expect(cached?.content).toBe('local edit')
    // The store must still show the local edit — not overwritten by the
    // now-stale remote pull.
    expect((storeState.roots.get(K('note')) as { title?: string } | undefined)?.title).toBe('Local Edit')
  })

  it('still writes and merges other paths in the same batch that were not touched locally', async () => {
    const backend = new FakeBackend()
    backend.seed('untouched.md', 'remote content', 'v2')
    backend.seed('edited.md', 'remote content 2', 'v2')
    mountBackend(backend)
    seedClean('fake-vault', 'untouched.md', 'old content', 'v1', Date.now())
    seedClean('fake-vault', 'edited.md', 'old content 2', 'v1', Date.now())

    const release = backend.blockNextReadFiles()
    const reconcilePromise = reconcileWithBackend(backend, 'fake-vault')
    await flush() // let reconcile capture its cacheLoadAll snapshot and reach the blocked readFiles call

    await recordLocalEdit('fake-vault', 'edited.md', 'local edit')
    release()
    await reconcilePromise

    expect(cacheStore.get(vp('fake-vault', 'untouched.md'))?.status).toBe('clean')
    expect(cacheStore.get(vp('fake-vault', 'untouched.md'))?.content).toBe('remote content')
    expect(cacheStore.get(vp('fake-vault', 'edited.md'))?.status).toBe('dirty')
    expect(cacheStore.get(vp('fake-vault', 'edited.md'))?.content).toBe('local edit')
  })
})

// ── reconcileWithBackend — the vault unregistered underneath an in-flight sync ──
//
// Reachable because registration fires its first sync un-awaited: the user can
// remove a vault in Settings while it is still running. The cache writes stay
// correct either way (they are keyed by vaultId, and removeVault drops those
// rows itself), but merging into the store would resurrect the layer that
// removal just dropped.
//
// Note what is NOT a hazard any more: another vault's reconcile landing late
// can no longer paint over this one, because each reconcile writes only its
// own layer.

describe('reconcileWithBackend — the vault being unregistered mid-flight', () => {
  it('still writes the cache but does not merge into the store when the vault was unmounted', async () => {
    const backend = new FakeBackend()
    backend.seed('note.md', 'remote v2', 'v2')
    mountBackend(backend)
    seedClean('fake-vault', 'note.md', 'remote v1', 'v1', Date.now())
    seedLayer('fake-vault', [{ entryKey: K('note') }])

    const release = backend.blockNextReadFiles()
    const reconcilePromise = reconcileWithBackend(backend, 'fake-vault')
    await flush()

    // The user removes the vault while readFiles is still in flight.
    unmountAllBackends()
    release()
    await reconcilePromise

    // Cache write completed — it is keyed by vaultId and stays correct.
    expect(cacheStore.get(vp('fake-vault', 'note.md'))?.content).toBe('remote v2')
    // ...but the layer was not rebuilt under a vault that no longer exists.
    expect(storeState.items).toEqual([{ entryKey: K('note') }])
  })
})

// ── Reserving the slugs of files this device has not read yet ─────────────
//
// The incident: an item created during the first sync of a week-stale vault
// took a slug the remote already owned. The store is a picture of what has
// been *pulled*, so a file added on another device that week read as a free
// slug; the push went out as a create, the backend refused it, and what should
// have been two unrelated notes resolved as a conflict copy — with the remote's
// content landing under the title the user had just typed.
//
// `statAll` already knows the answer. It arrives on the first round trip of a
// cycle, well before the reads that fold content into the store, so publishing
// it is what shortens the exposure from the whole cycle to that first request.

describe('reconcileWithBackend — publishing the backend listing', () => {
  it('reserves every listed path, including ones this cycle has not pulled yet', async () => {
    const backend = new FakeBackend()
    backend.seed('note.md',     'remote', 'v1')
    backend.seed('buy-milk.md', 'from the corner shop', 'v2')
    mountBackend(backend)

    const release = backend.blockNextReadFiles()
    const reconcilePromise = reconcileWithBackend(backend, 'fake-vault')
    await flush()

    // Still mid-flight: nothing is in the store yet, but both slugs are spoken
    // for. This is the window the incident happened in.
    expect(storeState.items).toEqual([])
    expect([...(storeState.listedKeys.get('fake-vault') ?? [])].sort())
      .toEqual([K('buy-milk'), K('note')])

    release()
    await reconcilePromise
  })

  it('drops a path the backend no longer lists', async () => {
    const backend = new FakeBackend()
    backend.seed('gone.md', 'x', 'v1')
    mountBackend(backend)

    await reconcileWithBackend(backend, 'fake-vault')
    expect([...(storeState.listedKeys.get('fake-vault') ?? [])]).toEqual([K('gone')])

    await backend.delete('gone.md')
    await reconcileWithBackend(backend, 'fake-vault')
    expect([...(storeState.listedKeys.get('fake-vault') ?? [])]).toEqual([])
  })

  // Otherwise a cycle still in flight when the user removes a vault would
  // re-reserve slugs in a vault `removeVaultLayer` has just cleared, and
  // nothing would ever clear them again.
  it('publishes nothing for a vault that is no longer registered', async () => {
    const backend = new FakeBackend()
    backend.seed('note.md', 'remote', 'v1')
    // Never mounted (or unmounted while statAll was in flight — the backend is
    // threaded in by the caller, so the cycle still completes either way).
    await reconcileWithBackend(backend, 'fake-vault')

    expect(storeState.listedKeys.get('fake-vault')).toBeUndefined()
  })
})

// ── Debounced push queued (not dropped) while a sync is already running ────

describe('scheduleAutoPush / attemptPush — never strand a push dropped mid-sync', () => {
  it('queues a push requested while a sync is in flight and retries it once that sync settles', async () => {
    vi.useFakeTimers()
    try {
      const backend = new FakeBackend()
      mountBackend(backend)

      // runSync sets the module-private `_syncing` flag synchronously, before
      // its first internal await — so this captures the "sync already
      // running" window without needing to artificially block the backend.
      const syncPromise = syncToBackend()

      // A dirty write lands (and its debounced auto-push timer fires) while
      // the first sync above is still in flight. Before this fix, runSync's
      // `if (_syncing) return` silently dropped this request; it wouldn't be
      // retried until the next 60s autoSyncTick.
      seedDirty('fake-vault', 'task.md', 'queued content', undefined)
      flushPendingPush()

      await syncPromise
      expect(backend.writeCallCount).toBe(0) // queued, not yet pushed

      await vi.advanceTimersByTimeAsync(1000) // the re-armed debounce timer fires

      expect(backend.writeCallCount).toBe(1)
      expect(backend.get('task.md')?.content).toBe('queued content')
      expect(cacheStore.get(vp('fake-vault', 'task.md'))?.status).toBe('clean')
    } finally {
      vi.useRealTimers()
    }
  })
})

// ── flushPendingPush ─────────────────────────────────────────────────────

describe('flushPendingPush', () => {
  it('pushes a pre-seeded dirty file immediately, bypassing the 1s debounce', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedDirty('fake-vault', 'task.md', 'rescued content', undefined)

    flushPendingPush()
    await flush()

    expect(backend.writeCallCount).toBe(1)
    expect(backend.get('task.md')?.content).toBe('rescued content')
    expect(cacheStore.get(vp('fake-vault', 'task.md'))?.status).toBe('clean')
  })

  it('is a no-op when nothing is dirty and the vault is not yet due for a pull', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    // Establishes lastPullAt, so the vault isn't immediately due again — see
    // 'attemptPush piggybacks a pull when the vault is overdue' below for the
    // case where it is.
    await syncOnActivate(backend)
    const statAllAfterActivate = backend.statAllCallCount

    flushPendingPush()
    await flush()

    expect(backend.writeCallCount).toBe(0)
    expect(backend.statAllCallCount).toBe(statAllAfterActivate) // not due — no reconcile triggered
  })
})

// ── attemptPush piggybacks an overdue pull (finding #1) ──────────────────
//
// The debounced push a keystroke triggers used to always run push-only —
// `runSync(backend, { silent: true, pull: false })` — which meant a vault
// edited more often than its pull interval (autosave debounces to 1s; every
// vault kind's pull interval is far longer) never reached the reconcile that
// would pull someone else's change. See finding #1's evidence: a device that
// keeps typing sees other people's changes least often, which is backwards.

describe('attemptPush — piggybacks a pull once the vault is overdue for one', () => {
  it('a push-only cycle does not defer a due pull: pulling while typing reaches the same reconcile a full sync would', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    backend.seed('remote.md', '# from another device', 'v-remote')

    let now = 5_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

      seedDirty('fake-vault', 'task.md', 'local edit', undefined)
      scheduleAutoPush(backend)
      await vi.advanceTimersByTimeAsync(1000) // the 1s debounce fires attemptPush

      // First cycle ever for this vault: lastPullAt is still its initial 0, so
      // it's overdue by construction — attemptPush must pull, not just push.
      expect(backend.writeCallCount).toBe(1)
      expect(cacheStore.get(vp('fake-vault', 'remote.md'))?.content).toBe('# from another device')

      // Advance well past the local vault's 30s pull interval, then edit again.
      // A vault inside its own interval must still skip the pull (see the
      // no-op test above) — this is the case where it's actually overdue.
      now += 40_000
      seedDirty('fake-vault', 'task.md', 'second local edit', backend.get('task.md')?.version)
      backend.seed('remote2.md', '# a second remote file', 'v-remote2')
      scheduleAutoPush(backend)
      await vi.advanceTimersByTimeAsync(1000)

      expect(backend.writeCallCount).toBe(2)
      expect(cacheStore.get(vp('fake-vault', 'remote2.md'))?.content).toBe('# a second remote file')
    } finally {
      vi.useRealTimers()
      nowSpy.mockRestore()
    }
  })

  it('a vault inside its own pull interval still gets a push-only cycle', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    await syncOnActivate(backend) // establishes lastPullAt just now
    backend.seed('remote.md', '# should not be pulled yet', 'v-remote')

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      seedDirty('fake-vault', 'task.md', 'local edit', undefined)
      scheduleAutoPush(backend)
      await vi.advanceTimersByTimeAsync(1000)

      expect(backend.writeCallCount).toBe(1) // the push still happens
      // ...but no reconcile: the remote-only file must not have been pulled in.
      expect(cacheStore.has(vp('fake-vault', 'remote.md'))).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

// ── syncOnActivate ──────────────────────────────────────────────────────
//
// The first sync after a vault activates. Routed through runSync rather than
// calling reconcileWithBackend directly, which is what gives it pushDirty
// (subsuming the activation-site flushPendingPush), transient classification,
// and setLastSyncedAt. Activation fires it un-awaited on the painted path, so
// "never rejects" is a hard requirement, not a nicety.

describe('syncOnActivate', () => {
  it('pushes a previous session\'s dirty record and pulls remote changes in one cycle', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    // Stranded by a previous session — the old flushPendingPush()'s job.
    seedDirty('fake-vault', 'stranded.md', 'written while offline', undefined)
    // Landed on the backend since we last looked — the reconcile's job.
    backend.seed('remote.md', '# From another device', 'v-remote')

    await syncOnActivate(backend)

    expect(backend.writeCallCount).toBe(1)
    expect(backend.get('stranded.md')?.content).toBe('written while offline')
    expect(cacheStore.get(vp('fake-vault', 'remote.md'))?.content).toBe('# From another device')
  })

  it('sets lastSyncedAt, so the sync status does not read "Not synced yet" right after startup', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)

    await syncOnActivate(backend)

    expect(syncOf().lastSyncedAt).not.toBeNull()
  })

  it('resolves rather than rejecting when the backend is unreachable, and does not notify', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    backend.queueStatAllError(new TransientSyncError('offline'))

    // Activation fires this un-awaited; a rejection here would surface as an
    // unhandled rejection rather than a degraded-to-offline vault.
    await expect(syncOnActivate(backend)).resolves.toBeUndefined()

    expect(syncOf().offline).toBe(true)
    expect(notifyFns.notify).not.toHaveBeenCalled()
  })

  it('bypasses the backoff gate that would silence an autoSyncTick', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    // Arm the backoff with a failed sync.
    backend.queueStatAllError(new TransientSyncError('offline'))
    await syncToBackend()
    expect(backend.statAllCallCount).toBe(1)

    // A tick is gated by the backoff...
    autoSyncTick()
    await flush()
    expect(backend.statAllCallCount).toBe(1)

    // ...but a fresh activation is a deliberate moment and always attempts.
    await syncOnActivate(backend)
    expect(backend.statAllCallCount).toBe(2)
  })

  it('clears syncInProgress once the cycle settles', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)

    await syncOnActivate(backend)

    expect(syncOf().inProgress).toBe(false)
  })
})

// Whether a key is a write or a delete is decided by `persistEntries` against
// the data being committed, not inferred here from an absence — see
// `src/storeCommit.test.ts`. This file's job stops at "the bytes it was handed
// become durable".

// ── In-flight write registry ──────────────────────────────────────────────
//
// setData updates the store synchronously, but the matching Dexie write
// lands later (a real IndexedDB round trip in production). A reconcile
// landing in that gap sees a clean status for a path that is, in fact, about
// to change — and could merge remote content over it, or worse, resurrect a
// note whose delete is still in flight (mergeChangedIntoStore would re-add
// it and nothing would ever evict it again). The in-flight registry closes
// that gap: marked synchronously, before writeEntityToCache/
// deleteFromBackend's first await, so it is never observably absent while a
// write is outstanding.

describe('in-flight write registry — protects against a concurrent reconcile', () => {
  const oneItem = () => [{ date: '', time: null, source: 'explicit' as const, entryKey: K('note'), id: 'i1', metadata: {} }]

  it('a reconcile landing mid-write does not pull remote content over the pending write', async () => {
    const backend = new FakeBackend()
    backend.seed('note.md', 'remote content', 'v2') // genuinely absent from (not yet reflected in) the cache
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))

    const originalRecordLocalEdit = vi.mocked(recordLocalEdit).getMockImplementation()!
    let releaseWrite!: () => void
    const gate = new Promise<void>(resolve => { releaseWrite = resolve })
    vi.mocked(recordLocalEdit).mockImplementationOnce(async (...args: Parameters<typeof recordLocalEdit>) => {
      await gate
      return originalRecordLocalEdit(...args)
    })

    // markInFlight('note.md') fires synchronously inside writeEntityToCache,
    // before its first await — so it is already in effect the instant this
    // call returns control here, well before recordLocalEdit's gated write settles.
    const writePromise = writeEntityToCache(K('note'), 'gated content')

    await reconcileWithBackend(backend, 'fake-vault')
    expect(backend.readFilesCallCount).toBe(0)
    expect(backend.readAllCallCount).toBe(0)

    releaseWrite()
    await writePromise

    // The write itself still lands once released.
    expect(cacheStore.get(vp('fake-vault', 'note.md'))?.status).toBe('dirty')
  })

  it('overlapping writes for the same slug both settle safely, with reconcile blocked throughout', async () => {
    // Not a Set-vs-Map discriminating test: once either write's recordLocalEdit
    // call actually lands, planReconcile's own status!=='clean' check already
    // protects the record independently of skipPaths, so this passes either
    // way. It still pins the sane outcome for the overlap the refcount
    // targets — no crash, reconcile still blocked mid-overlap, last write
    // wins — see the in-flight registry's doc comment for why the refcount is
    // kept anyway (the nested self-heal case, and not relying on that
    // coincidence).
    const backend = new FakeBackend()
    backend.seed('note.md', 'remote content', 'v2')
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))

    const originalRecordLocalEdit = vi.mocked(recordLocalEdit).getMockImplementation()!
    let releaseA!: () => void
    let releaseB!: () => void
    const gateA = new Promise<void>(resolve => { releaseA = resolve })
    const gateB = new Promise<void>(resolve => { releaseB = resolve })
    vi.mocked(recordLocalEdit)
      .mockImplementationOnce(async (...args: Parameters<typeof recordLocalEdit>) => { await gateA; return originalRecordLocalEdit(...args) })
      .mockImplementationOnce(async (...args: Parameters<typeof recordLocalEdit>) => { await gateB; return originalRecordLocalEdit(...args) })

    const writeA = writeEntityToCache(K('note'), 'content A')
    const writeB = writeEntityToCache(K('note'), 'content B')

    releaseA()
    await writeA // the first write settles; the second is still in flight

    await reconcileWithBackend(backend, 'fake-vault')
    expect(backend.readFilesCallCount).toBe(0) // still blocked

    releaseB()
    await writeB

    expect(cacheStore.get(vp('fake-vault', 'note.md'))?.status).toBe('dirty')
  })

  it('clears its mark when the write itself fails', async () => {
    // The path that does not reach `recordLocalEdit`'s success — the one where
    // a leaked mark is easiest to introduce, since nothing downstream runs.
    const backend = new FakeBackend()
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))
    vi.mocked(recordLocalEdit).mockRejectedValueOnce(new Error('quota exceeded'))

    await writeEntityToCache(K('note'), 'content')

    expect(notifyFns.notifyError).toHaveBeenCalled()
    // A leaked mark here would keep 'note.md' in skipPaths forever, hiding a
    // genuine remote delete from ever being reconciled.
    seedClean('fake-vault', 'note.md', 'old content', 'v1', 0) // long-past updatedAt — outside PR1's grace window
    await syncToBackend()

    expect(cacheStore.has(vp('fake-vault', 'note.md'))).toBe(false)
  })
})

// ── Cross-tab coherence ─────────────────────────────────────────────────

// Two views of one vault (two tabs, or a tab plus the installed PWA) share one
// IndexedDB and nothing else, so before `startCrossTabSync` a second view's
// store simply never heard about the first view's writes — and its next save
// inherited the very version token that write had left in the shared row, so
// its CAS passed against content it had never seen (data-integrity survey
// 2026-09-05, finding #2). These drive the listener the way the other view
// does: write the shared cache, then announce the path on the channel.
//
// The announcement carries no content — the listener re-reads the row — which
// is also what makes two views converge rather than flip-flop when both write:
// whatever the row ends up holding is what both of them read back.

describe('startCrossTabSync — another view of the same vault', () => {
  const oneItem = () => [{ date: '', time: null, source: 'explicit' as const, entryKey: K('note'), id: 'i1', metadata: {} }]
  const NOTE = (title: string) => `---\ntitle: ${title}\n---\n\nOriginal body.\n`

  // BroadcastChannel delivery is a real event-loop task, not a microtask, so
  // it can be stretched arbitrarily by CPU contention just like the
  // CROSS_TAB_COALESCE_MS timer it feeds (#1031) — waiting a fixed number of
  // ticks for it to land is exactly the guess that made settle() flaky under
  // load. This probe is a second, independent subscription on the same
  // channel (separate from whatever startCrossTabSync itself is doing) that
  // counts deliveries, so settle() can confirm an announcement actually
  // arrived instead of assuming it did after some elapsed time.
  let announced = 0
  let delivered = 0
  let offDeliveryProbe: (() => void) | undefined

  beforeEach(() => {
    announced = 0
    delivered = 0
    offDeliveryProbe = onCacheChange(() => { delivered++ })
  })

  afterEach(() => { offDeliveryProbe?.() })

  function announce(channel: BroadcastChannel, change: { vaultId: string; paths: string[] }): void {
    announced++
    channel.postMessage(change)
  }

  /** The other view: it writes the shared row, then announces the path on its
   *  own channel object (ours never receives what it posts itself). */
  function otherView(): { write: (path: string, content: string) => void; close: () => void } {
    const channel = new BroadcastChannel('meridian-cache')
    return {
      write: (path, content) => {
        seedClean('fake-vault', path, content, 'v2', Date.now())
        announce(channel, { vaultId: 'fake-vault', paths: [path] })
      },
      close: () => { channel.close() },
    }
  }

  /** Wait for every announcement sent so far to actually have been delivered
   *  (the delivery probe above proves it, rather than assuming a fixed delay
   *  did), then for `isCrossTabSyncIdle` to confirm the coalesce timer it
   *  started and the fold that timer scheduled have both finished — again
   *  polled for, not guessed. Real timers throughout, not fake ones:
   *  BroadcastChannel delivery is the event loop's, not vitest's. */
  async function settle(): Promise<void> {
    await vi.waitFor(() => {
      if (delivered < announced) throw new Error('announcement not delivered yet')
    }, { timeout: 2000, interval: 5 })
    await vi.waitFor(() => {
      if (!isCrossTabSyncIdle()) throw new Error('cross-tab sync still flushing')
    }, { timeout: 2000, interval: 10 })
  }

  function titleInStore(slug: string): unknown {
    return (storeState.roots.get(K(slug)) as { title?: string } | undefined)?.title
  }

  it('folds the other view\'s write into this view\'s store', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))
    const stop = startCrossTabSync()
    const other = otherView()

    other.write('note.md', NOTE('Note (renamed by A)'))
    await settle()

    expect(titleInStore('note')).toBe('Note (renamed by A)')

    stop(); other.close()
  })

  it('evicts an entry the other view deleted', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))
    const stop = startCrossTabSync()
    const channel = new BroadcastChannel('meridian-cache')

    // A staged delete keeps its row (content '', status 'deleted') until the
    // push confirms it — an eviction here, not an entry with an empty title.
    cacheStore.set(vp('fake-vault', 'note.md'), {
      vaultPath: vp('fake-vault', 'note.md'), vaultId: 'fake-vault', path: 'note.md',
      content: '', status: 'deleted', updatedAt: Date.now(), version: 'v1',
    })
    announce(channel, { vaultId: 'fake-vault', paths: ['note.md'] })
    await settle()

    expect(storeState.roots.has(K('note'))).toBe(false)

    stop(); channel.close()
  })

  it('leaves a path this view has a write in flight for alone', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))
    const stop = startCrossTabSync()
    const other = otherView()

    // Same gating idiom as the in-flight registry tests above: markInFlight
    // fires synchronously inside writeEntityToCache, before its first await.
    const originalRecordLocalEdit = vi.mocked(recordLocalEdit).getMockImplementation()!
    let releaseWrite!: () => void
    const gate = new Promise<void>(resolve => { releaseWrite = resolve })
    vi.mocked(recordLocalEdit).mockImplementationOnce(async (...args: Parameters<typeof recordLocalEdit>) => {
      await gate
      return originalRecordLocalEdit(...args)
    })
    const writePromise = writeEntityToCache(K('note'), NOTE('Note (being written here)'))

    other.write('note.md', NOTE('Note (renamed by A)'))
    await settle()

    // Folding here would paint the row over an edit that is still only in this
    // view's store — the same hazard `effectiveSkip` guards in reconcile.
    expect(titleInStore('note')).toBe('Note')

    releaseWrite()
    await writePromise
    stop(); other.close()
  })

  it('ignores a vault this view has not registered', async () => {
    seedLayer('other-vault', [], new Map())
    const stop = startCrossTabSync()
    const channel = new BroadcastChannel('meridian-cache')

    seedClean('other-vault', 'note.md', NOTE('Renamed elsewhere'), 'v2', Date.now())
    announce(channel, { vaultId: 'other-vault', paths: ['note.md'] })
    await settle()

    expect(storeState.layers.get('other-vault')?.size ?? 0).toBe(0)

    stop(); channel.close()
  })

  it('coalesces a burst of announcements into one fold', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))
    const stop = startCrossTabSync()
    const other = otherView()
    const setVaultLayer = vi.mocked((await import('@/storeBridge')).setVaultLayer)
    setVaultLayer.mockClear()

    other.write('a.md', NOTE('A'))
    other.write('b.md', NOTE('B'))
    other.write('c.md', NOTE('C'))
    await settle()

    expect(setVaultLayer).toHaveBeenCalledTimes(1)
    expect(titleInStore('a')).toBe('A')
    expect(titleInStore('c')).toBe('C')

    stop(); other.close()
  })

  it('logs and carries on when a fold fails, rather than rejecting into nothing', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))
    const stop = startCrossTabSync()
    const other = otherView()
    // The fold is fire-and-forget by construction (the channel's handler cannot
    // await it), so a failure here has nowhere to go but an unhandled rejection
    // — which would take the whole tab down under a strict handler.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(cacheGetRecord).mockRejectedValueOnce(new Error('IndexedDB went away'))

    other.write('note.md', NOTE('Note (renamed by A)'))
    await settle()

    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining('cross-tab change'), expect.any(Error),
    )
    expect(titleInStore('note')).toBe('Note')

    errors.mockRestore()
    stop(); other.close()
  })

  it('stops listening once unsubscribed', async () => {
    const backend = new FakeBackend()
    mountBackend(backend)
    seedLayer('fake-vault', oneItem(), new Map([[K('note'), rootFor('note', { title: 'Note', tags: [], items: [] })]]))
    const stop = startCrossTabSync()
    stop()
    const other = otherView()

    other.write('note.md', NOTE('Note (renamed by A)'))
    await settle()

    expect(titleInStore('note')).toBe('Note')

    other.close()
  })
})

// ── parseFiles / reportParseFailures ────────────────────────────────────

describe('parseFiles', () => {
  it('loads every well-formed file and collects a named failure per malformed one, without blocking the rest', () => {
    const files = [
      { path: 'good.md', content: '---\ntitle: Good\ndate: "2026-04-08"\n---\n\nfine' },
      { path: 'bad.md', content: '---\ntitle: Bad: with a colon\ndate: "2026-04-08"\n---\n\noops' },
      { path: 'tabs.md', content: '---\ntitle: Tabs\ndefaults:\n\tdone: false\n---' },
      { path: 'dup.md', content: '---\ntitle: A\ntitle: B\n---' },
      { path: 'also-good.md', content: '---\ntitle: Also good\n---' },
    ]

    const { entries, failures } = parseFiles(files, VAULT)

    expect([...entries.keys()].sort()).toEqual([K('also-good'), K('good')].sort())
    expect(failures.map(f => f.key).sort()).toEqual([K('bad'), K('dup'), K('tabs')].sort())
    // Every failure carries enough to act on, and to reserve its slug.
    for (const f of failures) {
      expect(f.path).toMatch(/\.md$/)
      expect(f.problem.length).toBeGreaterThan(0)
    }
  })
})

describe('parseVaultFiles', () => {
  it('yields the same result as parseFiles, but only once every file is parsed', async () => {
    const files = Array.from({ length: 40 }, (_, i) => ({ path: `n${i}.md`, content: `---\ntitle: N${i}\n---` }))
    files.push({ path: 'bad.md', content: '---\ntitle: A\ntitle: B\n---' })
    const sync = parseFiles(files, VAULT)
    const idle = await parseVaultFiles(files, VAULT)
    expect([...idle.entries.keys()]).toEqual([...sync.entries.keys()])
    expect(idle.failures.map(f => f.key)).toEqual([K('bad')])
  })
})

// ── the deferred round-trip guard ───────────────────────────────────────
//
// The guard used to run inside the parseFiles loop, where it measured 75% of
// the total parse cost on a 300-file vault — all of it between the Dexie read
// and the agenda's first paint. It now runs in idle batches afterwards. What
// must not change is its coverage: every file that parsed still gets checked,
// and a real loss still reaches the user.

describe('parseFiles — round-trip guard scheduling', () => {
  const files = [
    { path: 'good.md', content: '---\ntitle: Good\n---' },
    { path: 'also-good.md', content: '---\ntitle: Also good\n---' },
    { path: 'broken.md', content: '---\ntitle: Bad: with a colon\n---' },
  ]

  it('does not run the guard during the parse itself', () => {
    const { entries } = parseFiles(files, VAULT)

    expect(entries.size).toBeGreaterThan(0)
    expect(roundTripLossMock).not.toHaveBeenCalled()
  })

  it('checks every file that parsed — and only those — once the audit runs', async () => {
    const { auditRoundTrip } = parseFiles(files, VAULT)
    auditRoundTrip()

    await vi.waitFor(() => { expect(roundTripLossMock).toHaveBeenCalledTimes(2) })
    // broken.md never parsed, so there is nothing to round-trip it against.
    expect(roundTripLossMock.mock.calls.map(c => c[0])).toEqual(['good.md', 'also-good.md'])
  })

  it('still surfaces a genuine loss to the user, just later', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    roundTripLossMock.mockReturnValue(['project="apollo"'])

    const { auditRoundTrip } = parseFiles([{ path: 'deferred-loss.md', content: '---\ntitle: X\n---' }], VAULT)
    expect(notifyFns.warn).not.toHaveBeenCalled()
    auditRoundTrip()

    await vi.waitFor(() => {
      expect(notifyFns.warn).toHaveBeenCalledWith(expect.stringContaining('deferred-loss.md'))
    })
    expect(notifyFns.warn).toHaveBeenCalledWith(expect.stringContaining('project="apollo"'))
    warnSpy.mockRestore()
  })
})

describe('reportParseFailures', () => {
  it('says in plain words why a single file is not shown, and that it is untouched', () => {
    const { failures } = parseFiles([{ path: 'bad.md', content: '---\ntitle: Bad\ndate: "2026-04-08\ndone: false\n---' }], VAULT)
    reportParseFailures(failures)
    expect(notifyFns.warn).toHaveBeenCalledWith("bad.md isn't shown: there's a formatting problem on line 3. Your file hasn't been changed.")
    expect(failures[0]?.hint).toBe('Missing closing "quote')
  })

  it('keeps the text of a refusal that is Meridian\'s own', () => {
    const { failures } = parseFiles([{ path: 'bad.md', content: '---\ninstances: nope\n---' }], VAULT)
    expect(failures[0]?.problem).toMatch(/^malformed frontmatter — /)
    expect(failures[0]?.hint).toBeUndefined()
  })

  it('lists every path when several files fail', () => {
    reportParseFailures([
      { path: 'bad.md', key: K('bad'), problem: 'x' },
      { path: 'tabs.md', key: K('tabs'), problem: 'y' },
    ])
    expect(notifyFns.warn).toHaveBeenCalledWith(expect.stringContaining('bad.md'))
    expect(notifyFns.warn).toHaveBeenCalledWith(expect.stringContaining('tabs.md'))
  })

  it('stays silent when there is nothing to report', () => {
    reportParseFailures([])
    expect(notifyFns.warn).not.toHaveBeenCalled()
  })
})

// ── Several vaults, registered and synced side by side ────────────────────
//
// The scheduler is serial and oldest-attempted-first, and every piece of
// per-vault state (backoff, dirty count, debounce) is keyed by vault id. What
// these pin is that one vault can never speak for another: not for its retry
// timing, not for its error, and not for its content.

describe('multi-vault sync', () => {
  it('keeps dirty counts and errors independent per vault', async () => {
    const a = new FakeBackend()          // 'fake-vault'
    const b = otherBackend('vault-b')
    mountBackend(a)
    mountBackend(b)

    seedDirty('vault-b', 'only-b.md', 'b content', undefined)
    a.queueStatAllError(new AuthSyncError('token revoked'))

    await syncToBackend('fake-vault')
    await syncToBackend('vault-b')

    expect(syncOf('fake-vault').error).toBe('token revoked')
    expect(syncOf('fake-vault').needsAttention).toEqual({ kind: 'reauth', message: 'token revoked' })
    expect(syncOf('vault-b').error).toBeNull()
    expect(syncOf('vault-b').needsAttention).toBeNull()
    expect(b.get('only-b.md')?.content).toBe('b content')
    // A's failure did not touch B's row, and vice versa.
    expect(syncOf('vault-b').offline).toBe(false)
  })

  it('does not let one vault\'s backoff gate another vault\'s tick', async () => {
    const a = new FakeBackend()
    const b = otherBackend('vault-b')
    mountBackend(a)
    mountBackend(b)

    let now = 2_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      a.queueStatAllError(new TransientSyncError('offline'))
      await syncToBackend('fake-vault')  // A is now in a 60s backoff
      expect(a.statAllCallCount).toBe(1)
      expect(b.statAllCallCount).toBe(0)

      now += 31_000                      // past local's 30s minimum, inside A's backoff
      autoSyncTick()
      await flush()

      expect(a.statAllCallCount).toBe(1) // still gated
      expect(b.statAllCallCount).toBe(1) // unaffected
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('honours each vault kind\'s own minimum interval', async () => {
    const local  = new FakeBackend()                    // local: 30s
    const github = otherBackend('vault-gh', 'github')   // github: 20s (see finding #1 — conditional statAll makes an unchanged poll free)
    mountBackend(local)
    mountBackend(github)

    let now = 3_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      autoSyncTick()
      await flush()
      expect(local.statAllCallCount).toBe(1)
      expect(github.statAllCallCount).toBe(1)

      // 22s on: past github's minimum, short of local's.
      now += 22_000
      autoSyncTick()
      await flush()
      expect(local.statAllCallCount).toBe(1)
      expect(github.statAllCallCount).toBe(2)

      // 32s since the first pull: past local's minimum too.
      now += 10_000
      autoSyncTick()
      await flush()
      expect(local.statAllCallCount).toBe(2)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('syncs oldest-attempted first, and never two cycles at once', async () => {
    const a = new FakeBackend()
    const b = otherBackend('vault-b')
    mountBackend(a)
    mountBackend(b)

    // A synced recently; B has never been attempted, so B must lead.
    const order: string[] = []
    const originalStatAllA = a.statAll.bind(a)
    const originalStatAllB = b.statAll.bind(b)
    vi.spyOn(a, 'statAll').mockImplementation(async () => { order.push('a'); return originalStatAllA() })
    vi.spyOn(b, 'statAll').mockImplementation(async () => { order.push('b'); return originalStatAllB() })

    await syncToBackend('fake-vault')
    order.length = 0

    let now = Date.now() + 10 * 60_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      autoSyncTick()
      await flush()
      // B has never been attempted, so it leads despite being registered second.
      expect(order).toEqual(['b', 'a'])

      // A tick that lands while a pass is still walking is dropped, not
      // interleaved — otherwise two cycles could run against one vault. Two
      // calls back to back therefore produce one pass, not two.
      now += 10 * 60_000
      order.length = 0
      autoSyncTick()
      autoSyncTick()
      await flush()
      // Both were attempted at the same mocked instant by the previous pass, so
      // the tie falls back to registration order.
      expect(order).toEqual(['a', 'b'])
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('flushPendingPush rescues dirty writes in every vault, not just one', async () => {
    const a = new FakeBackend()
    const b = otherBackend('vault-b')
    mountBackend(a)
    mountBackend(b)

    seedDirty('fake-vault', 'a.md', 'a content', undefined)
    seedDirty('vault-b',    'b.md', 'b content', undefined)

    flushPendingPush()
    await flush()

    expect(a.get('a.md')?.content).toBe('a content')
    expect(b.get('b.md')?.content).toBe('b content')
  })

  it('writeEntityToCache refuses an unregistered vault, and surfaces it', async () => {
    const a = new FakeBackend()
    mountBackend(a)
    seedLayer('ghost-vault', [{ entryKey: 'ghost-vault::note' }],
      new Map([['ghost-vault::note', rootFor('note', { title: 'Note', tags: [], items: [] })]]))

    await writeEntityToCache('ghost-vault::note' as EntryKey, 'content')

    expect(cacheStore.get(vp('ghost-vault', 'note.md'))).toBeUndefined()
    expect(notifyFns.warn).toHaveBeenCalledTimes(1)
    expect(notifyFns.warn.mock.calls[0]![0]).toContain('ghost-vault')
    expect(syncJournalEvents({ vaultId: 'ghost-vault' }).map(e => e.kind)).toEqual(['write-refused'])
  })

  it('deleteFromBackend refuses an unregistered vault, and surfaces it', async () => {
    const a = new FakeBackend()
    mountBackend(a)

    await deleteFromBackend('ghost-vault::note' as EntryKey)

    expect(cacheStore.get(vp('ghost-vault', 'note.md'))).toBeUndefined()
    expect(notifyFns.warn).toHaveBeenCalledTimes(1)
    expect(notifyFns.warn.mock.calls[0]![0]).toContain('ghost-vault')
    expect(syncJournalEvents({ vaultId: 'ghost-vault' }).map(e => e.kind)).toEqual(['write-refused'])
  })

  // The incident: an item created seconds after launch, while the first sync
  // of a week-stale vault was still running, was never saved and left no trace
  // in the repo.
  //
  // `restoreVaults` opens the paint gate as soon as phase 1 has painted every
  // vault's cached layer, and only then builds backends in phase 2 — behind an
  // expired GitHub token's refresh POST, or a local folder's permission probe.
  // The agenda is fully interactive for that whole window, so a save issued in
  // it reached `getBackend` and got `undefined`. That used to be treated as
  // "the vault is gone": the write was dropped, and because the store had
  // already committed, the entry stayed on screen looking saved until the next
  // reload took it away.
  //
  // Registration, not mounting, is what the cache actually needs — Dexie is
  // keyed by vault id, which the EntryKey already carries.
  describe('a save that lands before its vault has finished mounting', () => {
    beforeEach(() => {
      storeState.vaults = [{ id: 'late-vault', name: 'Late', kind: 'github' }]
    })

    it('is queued in the cache instead of dropped, and pushed once the vault mounts', async () => {
      seedLayer('late-vault', [{ entryKey: 'late-vault::buy-milk' }],
        new Map([['late-vault::buy-milk', rootFor('buy-milk', { title: 'Buy milk', tags: [], items: [] })]]))

      await writeEntityToCache('late-vault::buy-milk' as EntryKey, 'two litres')

      expect(cacheStore.get(vp('late-vault', 'buy-milk.md'))?.status).toBe('dirty')
      // No toast: nothing went wrong, the push is simply waiting on the mount.
      expect(notifyFns.warn).not.toHaveBeenCalled()
      expect(syncJournalEvents({ vaultId: 'late-vault' }).map(e => e.kind))
        .toEqual(['edit', 'write-deferred'])

      // Phase 2 finishes. syncOnActivate's pushDirty leg is what rescues it.
      const late = otherBackend('late-vault', 'github')
      mountBackend(late)
      await syncOnActivate(late)

      expect(late.get('buy-milk.md')?.content).toBe('two litres')
      expect(cacheStore.get(vp('late-vault', 'buy-milk.md'))?.status).toBe('clean')
    })

    it('stages a delete the same way', async () => {
      await deleteFromBackend('late-vault::gone' as EntryKey)

      expect(cacheStore.get(vp('late-vault', 'gone.md'))?.status).toBe('deleted')
      expect(notifyFns.warn).not.toHaveBeenCalled()
      expect(syncJournalEvents({ vaultId: 'late-vault' }).map(e => e.kind))
        .toEqual(['delete', 'write-deferred'])
    })

    it('still refuses a registered vault that has no writable side at all', async () => {
      // A subscription has no backend to ask about `readOnly` before it mounts,
      // so the ref's kind is what answers — otherwise this would accumulate
      // dirty rows nothing will ever push.
      storeState.vaults = [{ id: 'feed-vault', name: 'Feed', kind: 'ical' }]

      await writeEntityToCache('feed-vault::note' as EntryKey, 'content')

      expect(cacheStore.get(vp('feed-vault', 'note.md'))).toBeUndefined()
      expect(syncJournalEvents({ vaultId: 'feed-vault' }).map(e => e.kind)).toEqual(['write-refused'])
    })
  })

  it('writeEntityToCache refuses a read-only vault, silently', async () => {
    const ro = otherBackend('vault-ro')
    Object.defineProperty(ro, 'readOnly', { value: true })
    mountBackend(ro)
    seedLayer('vault-ro', [{ entryKey: 'vault-ro::note' }],
      new Map([['vault-ro::note', rootFor('note', { title: 'Note', tags: [], items: [] })]]))

    await writeEntityToCache('vault-ro::note' as EntryKey, 'content')

    expect(cacheStore.get(vp('vault-ro', 'note.md'))).toBeUndefined()
    expect(notifyFns.warn).not.toHaveBeenCalled()
    expect(syncJournalEvents({ vaultId: 'vault-ro' })).toEqual([])
  })

  // ── read-only vs. no-remote ───────────────────────────────────────────────
  // Two independent properties, and the iCal vault kind is why they had to be
  // separated: a subscription is read-only but IS polled, while the Tutorial
  // vault is read-only and is not polled at all.

  /** A read-only vault with a live remote — a calendar subscription. */
  function subscriptionBackend(id: string): FakeBackend {
    const backend = otherBackend(id, 'ical')
    Object.defineProperty(backend, 'readOnly', { value: true })
    return backend
  }

  it('auto-syncs a read-only vault that has a remote', async () => {
    const feed = subscriptionBackend('vault-ical')
    feed.seed('ical-abc.md', '---\ntitle: Event\n---\n', 'v1')
    mountBackend(feed)

    autoSyncTick()
    await flush()

    expect(feed.statAllCallCount).toBe(1)
    // The pull landed: the feed's entry is in the cache and in the store layer.
    expect(cacheStore.get(vp('vault-ical', 'ical-abc.md'))?.content).toContain('title: Event')
    expect(storeState.layers.get('vault-ical')?.size).toBeGreaterThan(0)
  })

  it('never pushes from a read-only vault, even when its cache holds dirty rows', async () => {
    const feed = subscriptionBackend('vault-ical')
    mountBackend(feed)
    seedDirty('vault-ical', 'ical-abc.md', 'local edit', undefined)

    autoSyncTick()
    await flush()

    expect(feed.writeCallCount).toBe(0)
    expect(feed.deleteCallCount).toBe(0)
  })

  it('never auto-syncs a vault with no remote', async () => {
    const sandbox = otherBackend('vault-sandbox', 'example')
    Object.defineProperty(sandbox, 'readOnly',  { value: true })
    Object.defineProperty(sandbox, 'hasRemote', { value: false })
    mountBackend(sandbox)

    autoSyncTick()
    await flush()

    expect(sandbox.statAllCallCount).toBe(0)
  })

  it('refreshes a subscription on an explicit "Sync now"', async () => {
    const feed = subscriptionBackend('vault-ical')
    feed.seed('ical-abc.md', '---\ntitle: Event\n---\n', 'v1')
    mountBackend(feed)

    await syncToBackend()

    expect(feed.statAllCallCount).toBe(1)
  })
})
