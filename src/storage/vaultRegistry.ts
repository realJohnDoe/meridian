import { cacheInit } from '@/storage/cache/db'
import { cacheLoadAll, cacheHasLiveFiles, applyRemoteBatch, cacheDeleteAll } from '@/storage/cache/files'
import { handleSave, credentialsSave } from '@/storage/cache/credentials'
import {
  vaultRefsSave, vaultRefsLoad, activeVaultIdSave, activeVaultIdLoad,
  exampleVaultRemovedLoad, exampleVaultRemovedSave,
} from '@/storage/cache/registry'
import { titleToSlug, keyVaultId } from '@/fileIO'
import { diskPickDirectory } from './fs'
import { LocalBackend }   from './localBackend'
import { ExampleBackend } from './exampleBackend'
import { DeviceBackend }  from './deviceBackend'
import { vaultKindOps } from './vaultKinds'
import type { OAuthTokens } from './githubOAuth'
import type { StorageBackend } from './backend'
import { DEVICE_REF, isFolderVault } from '@/vaultRef'
import type { VaultRef, GitHubVaultRef, IcalVaultRef, VaultColor } from '@/vaultRef'
import {
  getVaults, getVaultLayer, setStoreState, setVaultLayer, removeVaultLayer,
  setVaultSync, removeVaultSync, getUnreadableFiles, setUnreadableFiles,
  loadGlobalPrefs, getDefaultVaultId, setDefaultVaultId,
} from '@/storeBridge'
import { notify, notifyError, warn } from './notifications'
import { getBackend, mountBackend, unmountBackend } from './backends'
import { updateSyncUI } from './syncUI'
import { syncOnActivate } from './syncScheduler'
import { dropSyncState } from './syncState'
import { parseVaultFiles, reportParseFailures, type ParseFailure } from './parseReport'
import { replayStashedWrites } from './writeStash'

// ── VAULT-CHANGE NOTIFICATION ──────────────────────────────────

export interface VaultChange {
  /**
   * Whether this change replaced content the calendar had already derived
   * views from.
   *
   * False on the cache-first restore path, where `hydrateFromCache` painted
   * these same vaults before activation even started — so everything derived
   * from that content (cached expansions, agenda sections, scroll position) is
   * still valid and must not be thrown away. Discarding it there cost a full
   * re-expansion and re-grouping on the critical path to the agenda's first
   * correct frame, for content that had not changed.
   *
   * True when a vault is registered or removed, and for a restore whose caches
   * were all empty — all of which do change what the agenda is grouping.
   */
  contentReplaced: boolean
}

const _vaultChangedListeners = new Set<(change: VaultChange) => void>()

export function onVaultChanged(fn: (change: VaultChange) => void): () => void {
  _vaultChangedListeners.add(fn)
  return () => _vaultChangedListeners.delete(fn)
}

function emitVaultChanged(change: VaultChange): void {
  _vaultChangedListeners.forEach(fn => fn(change))
}

// ── CONSTANTS ─────────────────────────────────────────────────

const EXAMPLE_REF: VaultRef = { id: 'example', name: 'Tutorial', kind: 'example' }

const isMountableKind = (ref: VaultRef): boolean => vaultKindOps(ref).mountable

// ── VAULT IDS ─────────────────────────────────────────────────

/**
 * A readable id for a brand-new vault, derived once at creation and then
 * persisted — never regenerated.
 *
 * The id is the single identity: the Dexie partition key (`vp(vaultId, path)`),
 * the credential key, the localStorage pref suffix, **and** the URL segment
 * (`/entry/<vault>/<slug>`). That last use is why it stops being a UUID: a
 * bookmark reading `/entry/realjohndoe-meridian/meeting-notes` is legible where
 * one reading `/entry/3f2a5c9e-…/meeting-notes` is not.
 *
 * It cannot be *derived* from the vault's properties, which is why it is
 * assigned rather than computed: `owner/repo@branch` is a genuine natural key
 * but contains `/` and `@` (unusable as a path segment); a local folder's name
 * is neither unique nor stable across re-picking; and an iCal URL is unique but
 * is the user's secret address. So it is assigned once, from the name, and
 * uniquified against the ids already taken — including `example`, which the
 * synthesized Tutorial vault always holds.
 *
 * Vaults that already exist keep their UUIDs. There is no migration, and that
 * is deliberate: moving an id would have to move Dexie rows, a GitHub token and
 * an FS handle in lockstep, and a half-applied move orphans a credential. The
 * trade is that their URLs stay ugly until they are re-added.
 */
export function newVaultId(name: string, taken: Set<string>): string {
  const base = titleToSlug(name)
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/** Ids already in use — the persisted vaults plus the synthesized Tutorial one. */
async function takenVaultIds(): Promise<Set<string>> {
  const existing = await vaultRefsLoad()
  return new Set([EXAMPLE_REF.id, ...existing.map(r => r.id)])
}

// ── REGISTRY HELPER ───────────────────────────────────────────

async function updateVaultRefs(mutate: (current: VaultRef[]) => VaultRef[], prefer?: string): Promise<void> {
  const updated = mutate(await vaultRefsLoad())
  await vaultRefsSave(updated)
  await publishVaults(updated, prefer)
}

/** The read of the device vault's cache that its latest mount started. */
let devicePaint: Promise<boolean> | undefined

/**
 * Publish the registered set: the `persisted` refs plus the two vaults the app
 * registers itself. The only writer of the store's `vaults`, so neither can be
 * forgotten when the set changes.
 *
 * The device vault is there while no folder is connected, so a new entry always
 * has somewhere to go, and for as long as it holds entries. It is mounted or
 * unmounted here to match; resolves to whether that painted any entries.
 * `prefer` is passed on to `reconcileDefaultVault`.
 */
async function publishVaults(persisted: VaultRef[], prefer?: string | null): Promise<boolean> {
  const [exampleRemoved, hasRows, kept] = await Promise.all([
    exampleVaultRemovedLoad(), cacheHasLiveFiles(DEVICE_REF.id), activeVaultIdLoad(),
  ])
  // A person who chose to keep new entries on this device (joining someone's
  // calendar) keeps it as the default, so it stays registered while empty.
  const keepDevice = kept === DEVICE_REF.id
  // The layer too: an entry written a moment ago may not have its row yet.
  const device = keepDevice || !persisted.some(isFolderVault) || hasRows || getVaultLayer(DEVICE_REF.id).size > 0
  const vaults = [...(exampleRemoved ? [] : [EXAMPLE_REF]), ...(device ? [DEVICE_REF] : []), ...persisted]
  // The one display order, by name: every list of vaults reads it from here.
  setStoreState({ vaults: [...vaults].sort((a, b) => a.name.localeCompare(b.name)) })
  // Favourites and the view filter span every registered vault at once, so the
  // registered set changing is exactly when they must be re-read.
  loadGlobalPrefs(vaults.map(r => r.id))
  reconcileDefaultVault(vaults, prefer, keepDevice)

  if (!device) { dropVault(DEVICE_REF.id); return false }
  // Mounted is not yet painted: a folder connected during boot must still see
  // the entries here, or it is never asked to take them.
  if (getBackend(DEVICE_REF.id)) { await devicePaint; return false }
  const backend = new DeviceBackend()
  mountBackend(backend)
  devicePaint = hydrateFromCache(backend.id)
  const painted = await devicePaint
  updateSyncUI(backend)
  return painted
}

/** Publish the registered set again, once the device vault may have lost its last entry. */
export async function republishVaults(): Promise<void> {
  await publishVaults(await vaultRefsLoad())
}

/** Unmount a vault and forget everything held in memory for it. */
function dropVault(id: string): void {
  unmountBackend(id)
  dropSyncState(id)
  removeVaultLayer(id)
  removeVaultSync(id)
}

/**
 * Unregister the Tutorial vault.
 *
 * Separate from the generic `removeVault` path below because the Tutorial
 * vault is never one of the refs `updateVaultRefs` persists — it is
 * synthesized, not backed by a credential — so its "removed" state is its own
 * flag rather than an absence from that list. Idempotent: safe to call
 * whether or not the vault is currently mounted.
 */
async function removeExampleVault(): Promise<void> {
  dropVault(EXAMPLE_REF.id)
  await exampleVaultRemovedSave(true)
  await publishVaults(await vaultRefsLoad())
  emitVaultChanged({ contentReplaced: true })
}

// ── DEFAULT VAULT ─────────────────────────────────────────────

/**
 * Keep `defaultVaultId` pointing at a registered, writable vault: a folder if
 * there is one, else the device vault.
 *
 * Called whenever the registered set changes. The default is where new entries
 * go, so it must never dangle at a removed vault (saves would be refused by
 * `writeEntityToCache`) nor at a read-only one. `prefer` is
 * consulted first — the legacy `activeVaultId` on the restore path, the
 * freshly added vault on the add path. `keepDevice` is the person's saved
 * choice to keep new entries on this device, which no folder overrides.
 */
function reconcileDefaultVault(refs: VaultRef[], prefer?: string | null, keepDevice = false): void {
  if (keepDevice) { setDefaultVaultId(DEVICE_REF.id); return }
  const folders = refs.filter(isFolderVault)
  const current = getDefaultVaultId()
  if (current && folders.some(r => r.id === current)) return
  const next = folders.find(r => r.id === prefer) ?? folders[0] ?? refs.find(r => r.kind === 'device')
  setDefaultVaultId(next?.id ?? null)
}

// ── ACTIVATION HELPERS ─────────────────────────────────────────

/**
 * Replace this vault's contribution to `unreadableFiles`, leaving every other
 * vault's entries alone. The map is global and keyed by `EntryKey`, so the
 * vault half of the key is what makes the partition exact.
 */
function setVaultUnreadable(
  vaultId: string, failures: ParseFailure[],
): void {
  const next = new Map(
    [...getUnreadableFiles()].filter(([key]) => keyVaultId(key) !== vaultId),
  )
  for (const f of failures) next.set(f.key, f)
  setUnreadableFiles(next)
}

/**
 * Paints one vault's layer from the Dexie cache. Returns whether there was
 * anything to paint — the caller uses that to decide whether the skeleton can
 * come down now or must stay up until the first sync fills the store.
 */
async function hydrateFromCache(vaultId: string): Promise<boolean> {
  const cached = (await cacheLoadAll(vaultId)).filter(r => r.status !== 'deleted')
  if (cached.length === 0) {
    setVaultLayer(vaultId, new Map())
    setVaultUnreadable(vaultId, [])
    return false
  }
  const { entries, failures, auditRoundTrip } = await parseVaultFiles(cached, vaultId)
  setVaultLayer(vaultId, entries)
  setVaultUnreadable(vaultId, failures)
  reportParseFailures(failures)
  auditRoundTrip()
  return true
}

/**
 * Mount the Tutorial vault and load its synthesized content.
 *
 * Stays on its own cache-free path — no Dexie rows, no `runSync` — because its
 * files are generated fresh on every load and there is no remote to reconcile
 * against. Only the *store write* is an ordinary layer write like every other
 * backend's: the old `setData(...)` replaced the whole store, which was
 * harmless when this was the only vault but would now wipe out every other
 * registered vault's content the moment the Tutorial vault (re-)mounts.
 */
async function mountExampleVault(): Promise<void> {
  const backend = new ExampleBackend()
  mountBackend(backend)
  const files = await backend.readAll()
  const { entries, failures, auditRoundTrip } = await parseVaultFiles(files, backend.id)
  setVaultLayer(backend.id, entries)
  setVaultUnreadable(backend.id, failures)
  reportParseFailures(failures)
  auditRoundTrip()
  updateSyncUI(backend)
}

/**
 * Load a vault's content — paint whatever the cache holds, then sync in the
 * background.
 *
 * `prePainted` means the caller already ran hydrateFromCache for this vault
 * *before* the network work started (the whole point of the cache-first
 * restore) — so we don't read the same rows out of Dexie twice.
 *
 * The first sync is deliberately not awaited when something is on screen:
 * statAll + readFiles + Dexie writes take seconds on a large vault, and the
 * user is already looking at correct content — the sync only refines it. It
 * IS awaited when the cache was empty, because then the skeleton is the only
 * thing on screen and clearing it early would flash an empty agenda.
 *
 * syncOnActivate also subsumes the old flushPendingPush() call here: its
 * pushDirty leg rescues anything a previous session left dirty, in the same
 * cycle as the reconcile rather than as a second racing one.
 */
async function loadVaultContent(backend: StorageBackend, prePainted = false): Promise<void> {
  const painted = prePainted || await hydrateFromCache(backend.id)
  updateSyncUI(backend)

  if (painted) {
    setStoreState({ vaultLoading: false })
    // .catch is belt-and-braces: runSync swallows its own errors, so this can
    // only ever fire if that invariant is broken later.
    void syncOnActivate(backend).catch((e: unknown) => console.warn('[vault] activation sync failed:', e))
  } else {
    await syncOnActivate(backend)
  }
}

type MountOutcome = 'granted' | 'offline' | 'prompt' | 'denied' | 'no-credential'

/**
 * Mount one local/github vault: build its backend, check permission, register
 * it in the backend map, and load its content.
 *
 * `interactive: false` (restore) surfaces a `'prompt'` outcome by mounting the
 * vault in needs-reconnect state instead of syncing it — its cached content
 * still paints, so the entries are readable, they just can't be refreshed
 * until the user grants permission. `interactive: true` (a reconnect click)
 * actively requests permission, which never resolves to `'prompt'`. This
 * applies to `local` only — a `github`/`ical` ref skips the probe entirely on
 * a non-interactive restore; see the check below.
 *
 * `prePainted` says the caller already hydrated this vault from cache (the
 * restore path does, before any network work) so neither branch below reads
 * the same Dexie rows a second time.
 */
async function mountVaultRef(
  ref: VaultRef, interactive: boolean, prePainted = false,
): Promise<MountOutcome> {
  const backend = await vaultKindOps(ref).build(ref)
  if (!backend) return 'no-credential'

  // Skipping the probe on restore means one dropped request can no longer
  // leave a network vault unmounted for the rest of the session. A reconnect
  // click (interactive: true) still probes, because a human is waiting on
  // the answer.
  if (!vaultKindOps(ref).probesOnRestore && !interactive) {
    mountBackend(backend)
    setVaultSync(ref.id, { needsAttention: null })
    await loadVaultContent(backend, prePainted)
    return 'granted'
  }

  const perm = await backend.ensurePermission(interactive)
  // 'unreachable' is emphatically not 'denied': the credential is fine, the
  // network isn't. Mount exactly as for 'granted' — writable, hydrated from
  // cache — so offline edits are recorded as dirty in Dexie and pushed on
  // reconnect. The offline flag and the retry backoff are set by the
  // background sync's own transient classification in runSync, not here, so
  // there stays exactly one writer for that state.
  if (perm === 'granted' || perm === 'unreachable') {
    mountBackend(backend)
    setVaultSync(ref.id, { needsAttention: null })
    await loadVaultContent(backend, prePainted)
    return perm === 'granted' ? 'granted' : 'offline'
  }
  if (perm === 'prompt' && !interactive) {
    // Mounted, but flagged: the scheduler will attempt it and fail harmlessly
    // until the user clicks through from SyncButton's popover.
    mountBackend(backend)
    setVaultSync(ref.id, {
      needsAttention: { kind: 'fs-permission', message: `Permission needed for "${ref.name}" — reconnect.` },
    })
    if (!prePainted) await hydrateFromCache(ref.id)
    updateSyncUI(backend)
    return 'prompt'
  }
  return 'denied'
}

/** A vault that was just connected, and whether connecting it removed the Tutorial vault. */
export interface ConnectedVault {
  id:             string
  name:           string
  tutorialHidden: boolean
}

/**
 * `joined`: the vault is someone else's, reached by an invite link. When it is
 * the person's first folder, new entries stay on this device until they pick it.
 */
async function registerAndMount(ref: VaultRef, backend: StorageBackend, joined = false): Promise<ConnectedVault> {
  // Any real vault, not only a writable one: once a subscription is showing the
  // user their own calendar, the tutorial's sample entries are noise in that
  // same agenda.
  const wasFirstRealVault = (await vaultRefsLoad()).filter(isMountableKind).length === 0
  if (joined && !(await vaultRefsLoad()).some(isFolderVault)) await activeVaultIdSave(DEVICE_REF.id)
  await updateVaultRefs(existing => [...existing, ref], ref.id)
  let tutorialHidden = false
  try {
    mountBackend(backend)
    const files = await backend.readAll((loaded, total) => setStoreState({ vaultLoadProgress: { loaded, total } }))
    await applyRemoteBatch(backend.id, files).catch(async (e: unknown) => {
      // The chunks that committed before the failure are cached as current, so
      // no later sync would load them into the store.
      await hydrateFromCache(backend.id)
      throw e
    })
    // Once a real vault is showing the user their own calendar, the
    // Tutorial's sample entries are noise in that same agenda — remove it by
    // default, the same as if the user had removed it themselves. A no-op if
    // it was already removed (e.g. the user removed it earlier this session).
    if (wasFirstRealVault && getVaults().some(v => v.id === EXAMPLE_REF.id)) {
      await removeExampleVault()
        .then(() => { tutorialHidden = true })
        .catch((e: unknown) => console.warn('[vault] removeExampleVault failed:', e))
    }
    await loadVaultContent(backend)
    emitVaultChanged({ contentReplaced: true })
  } finally {
    // Reset even on a thrown/failed load, so a retry (or the next vault) never
    // inherits a stale "N of M" from an aborted first connect.
    setStoreState({ vaultLoadProgress: null })
  }
  return { id: ref.id, name: ref.name, tutorialHidden }
}

// ── VAULT LIFECYCLE ───────────────────────────────────────────

export async function restoreVaults(): Promise<void> {
  try {
    await restoreVaultsInner()
  } finally {
    setStoreState({ vaultLoading: false })
  }
}

/**
 * Mount every registered vault, not just one.
 *
 * Registered *is* mounted under the multi-vault model: there is no "active"
 * vault to pick, so the restore is a loop rather than a choice. The two-phase
 * shape is what keeps first paint fast — every vault's cache is painted before
 * *any* vault's credentials, permission probes or network round trips are
 * touched, so the agenda renders from Dexie in one pass instead of waiting on
 * the slowest vault's OAuth refresh.
 *
 * Failures are per vault: a GitHub vault with a dead token leaves its cached
 * entries on screen and does not stop the local folder beside it from syncing.
 */
async function restoreVaultsInner(): Promise<void> {
  try {
    await cacheInit()

    const savedRefs = await vaultRefsLoad()
    const mountable = savedRefs.filter(isMountableKind)

    // `null` means no decision has ever been recorded — either a fresh
    // install, or one that predates this flag. An install that predates it
    // and already has a real vault already dismissed the Tutorial vault under
    // the old one-time hide-from-the-filter behavior; migrate that into an
    // explicit removal, once, rather than resurrecting it. A fresh install
    // (no real vault yet) keeps the Tutorial vault registered.
    let exampleRemoved = await exampleVaultRemovedLoad()
    if (exampleRemoved === null) {
      exampleRemoved = mountable.length > 0
      await exampleVaultRemovedSave(exampleRemoved)
    }

    // Before anything reads the cache, so the paint below, the first sync and
    // the check for entries on this device all see an edit the previous page
    // was killed in the middle of saving.
    await replayStashedWrites([DEVICE_REF, ...savedRefs])

    // The legacy single-vault pointer, still the best guess at which vault the
    // user thinks of as theirs. Only consulted when no default has been chosen
    // under the new model.
    const devicePainted = await publishVaults(savedRefs, await activeVaultIdLoad())

    // ── Phase 1: cache-first paint, every vault ─────────────────────
    // One indexed Dexie query per vault; no network, no credential, no
    // permission check. Everything in phase 2 — buildBackend's possible OAuth
    // refresh POST to the Worker (GitHub App tokens last 8h, so most
    // first-open-of-the-day restores hit it), ensurePermission's two round
    // trips, then statAll + readFiles — only *refines* content the user can
    // already see. None of it may gate first paint.
    const prePainted = new Map<string, boolean>([[DEVICE_REF.id, devicePainted]])
    for (const ref of mountable) {
      prePainted.set(ref.id, await hydrateFromCache(ref.id))
    }

    // The Tutorial vault is cache-free and cheap (synthesized in memory), so
    // it is mounted here rather than in either phase's loop — only when it is
    // still registered; once removed it stays unmounted like any other vault.
    if (!exampleRemoved) await mountExampleVault()

    // ── The paint gate ──────────────────────────────────────────────
    // Released only once *every* cached vault — the Tutorial vault included —
    // is in the store, never after the first one lands.
    //
    // The agenda seeds its scroll position from the row list it first mounts
    // with (see computeAgendaScrollRestore), so a vault whose layer arrives after
    // that inserts rows above the viewport and shifts the day on screen. The
    // anchoring in AgendaView recovers from it, but recovery is approximate —
    // it re-pins to an estimated row position — and there is no reason to need
    // it here: phase 1 is all indexed Dexie reads, so waiting for the rest of
    // it costs a few milliseconds and makes the first frame the correct one.
    //
    // This is why a lone GitHub vault always looked fine while GitHub +
    // Tutorial or GitHub + iCal drifted: nothing to do with the vault kinds
    // (they hydrate through this identical loop), only with whether a second
    // layer landed after the gate had already been released.
    if ([...prePainted.values()].some(Boolean)) setStoreState({ vaultLoading: false })

    // ── Phase 2: credentials, permission, first sync ────────────────
    for (const ref of mountable) {
      try {
        const outcome = await mountVaultRef(ref, false, prePainted.get(ref.id) ?? false)
        if (outcome === 'no-credential') {
          warn(vaultKindOps(ref).notices.noCredentialOnRestore(ref.name))
        }
        // `github`/`ical` skip the probe on restore (see mountVaultRef), so
        // `outcome` is always 'granted' for them here — never 'denied', never
        // 'prompt'. A dropped request just means a failed first sync, which
        // runSync retries on its own; there is nothing to notify about.
      } catch (e) {
        // One vault's failure must not abort the others' restore.
        console.warn(`[vault] could not mount "${ref.name}":`, e)
      }
    }

    emitVaultChanged({ contentReplaced: ![...prePainted.values()].some(Boolean) })
  } catch (e) {
    console.warn('[vault] restoreVaults failed:', e)
    // Even a total failure leaves the Tutorial vault, so the app has content.
    await mountExampleVault().catch(() => {})
  }
}

/**
 * Re-request filesystem permission for a local vault the restore parked in
 * needs-reconnect state, and finish mounting it on success.
 *
 * This is what the "Permission needed" row in `SyncButton`'s popover clicks
 * through to. It has to be driven by a user gesture — that is the whole reason
 * the restore path cannot do it — which is why it lives here rather than in the
 * scheduler.
 */
export async function reconnectVault(id: string): Promise<void> {
  try {
    const ref = getVaults().find(v => v.id === id)
    if (!ref || !isFolderVault(ref)) return

    const outcome = await mountVaultRef(ref, true)
    if (outcome === 'no-credential') {
      notify(vaultKindOps(ref).notices.noCredentialOnReconnect(ref.name))
      return
    }
    if (outcome === 'offline') {
      // The vault IS mounted and writable — opened from its local copy. A
      // warning, not an error: nothing is broken and nothing is lost.
      warn(`You're offline — "${ref.name}" opened from your local copy. Changes will sync when you reconnect.`)
      return
    }
    if (outcome !== 'granted') {
      notify(vaultKindOps(ref).notices.denied(ref.name))
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    console.error('[vault] reconnectVault failed:', e)
    notifyError('Could not reconnect folder', e)
  }
}

/**
 * Choose which vault new entries go to. Purely a preference write — every
 * registered vault is already mounted and synced, so nothing loads, unloads or
 * re-syncs here. That is the whole point of splitting `activeVaultId` apart.
 */
export function setDefaultVault(id: string): void {
  const ref = getVaults().find(v => v.id === id)
  if (!ref || !isFolderVault(ref)) return
  setDefaultVaultId(id)
  void activeVaultIdSave(id)
}

/**
 * Rename a registered vault. The id — and so every URL, Dexie row, credential
 * key and pref key keyed off it — is untouched; only the display name changes.
 *
 * A no-op for the synthesized Tutorial vault: it is never in the persisted
 * list `updateVaultRefs` maps over, so `id: 'example'` simply matches nothing.
 */
export async function renameVault(id: string, name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed) return
  await updateVaultRefs(current => current.map(r => (r.id === id ? { ...r, name: trimmed } : r)))
}

/**
 * Set (or, with `null`, clear) a registered vault's color tag.
 *
 * Same no-op-for-the-Tutorial-vault shape as `renameVault` above, for the
 * same reason: `id: 'example'` is never in the persisted list this maps
 * over, since the synthesized Tutorial vault has no ref to update.
 */
export async function setVaultColor(id: string, color: VaultColor | null): Promise<void> {
  await updateVaultRefs(current => current.map(r => (r.id === id ? { ...r, color: color ?? undefined } : r)))
}

/**
 * Set (or, with `null`, clear) a registered vault's auto-archive threshold —
 * plans/archived-entries.md 4c. Same no-op-for-the-Tutorial-vault shape as
 * `renameVault`/`setVaultColor` above.
 */
export async function setVaultRetentionDays(id: string, days: number | null): Promise<void> {
  await updateVaultRefs(current => current.map(r => (r.id === id ? { ...r, retentionDays: days ?? undefined } : r)))
}

/** `setVaultRetentionDays` for the auto-delete threshold. */
export async function setVaultDeleteAfterDays(id: string, days: number | null): Promise<void> {
  await updateVaultRefs(current => current.map(r => (r.id === id ? { ...r, deleteAfterDays: days ?? undefined } : r)))
}

/** Resolves to the connected vault, or `undefined` if the picker was cancelled or the add failed. */
export async function addLocalVault(): Promise<ConnectedVault | undefined> {
  try {
    await cacheInit()
    const handle = await diskPickDirectory()
    const id     = newVaultId(handle.name, await takenVaultIds())

    await handleSave(id, handle)

    const ref: VaultRef = { id, name: handle.name, kind: 'local' }
    const backend = new LocalBackend(id, handle.name, handle)
    return await registerAndMount(ref, backend)
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      console.error('[vault] addLocalVault failed:', e)
      notifyError('Could not connect folder', e)
    }
  }
}

/**
 * Re-register the Tutorial vault after it has been removed. A no-op if it is
 * already registered.
 */
export async function addExampleVault(): Promise<void> {
  try {
    await cacheInit()
    if (!(await exampleVaultRemovedLoad())) return
    await exampleVaultRemovedSave(false)
    await publishVaults(await vaultRefsLoad())
    await mountExampleVault()
    emitVaultChanged({ contentReplaced: true })
  } catch (e) {
    console.error('[vault] addExampleVault failed:', e)
    notifyError('Could not add the Tutorial', e)
  }
}

export interface GitHubOAuthVaultConfig {
  owner:        string
  repo:         string
  branch:       string
  accessToken:  string
  refreshToken: string
  expiresAt:    number
}

/** Resolves to the connected vault, or `undefined` when connecting failed (already notified). */
export async function addGitHubVaultOAuth(cfg: GitHubOAuthVaultConfig, joined = false): Promise<ConnectedVault | undefined> {
  try {
    await cacheInit()
    const id = newVaultId(`${cfg.owner}/${cfg.repo}`, await takenVaultIds())

    const { GitHubBackend } = await import('./githubBackend')
    const backend = new GitHubBackend(id, `${cfg.owner}/${cfg.repo}`, {
      owner: cfg.owner, repo: cfg.repo, branch: cfg.branch, token: cfg.accessToken,
    })
    const perm = await backend.ensurePermission(true)
    if (perm === 'unreachable') {
      notify("You're offline — connecting a GitHub repository needs a network connection.")
      return
    }
    if (perm !== 'granted') {
      notify('Could not connect to GitHub repository — check the App has write access to it.')
      return
    }

    await credentialsSave(id, { accessToken: cfg.accessToken, refreshToken: cfg.refreshToken, expiresAt: cfg.expiresAt })

    const ref: GitHubVaultRef = {
      id,
      name:   `${cfg.owner}/${cfg.repo}`,
      kind:   'github',
      github: { owner: cfg.owner, repo: cfg.repo, branch: cfg.branch },
    }
    return await registerAndMount(ref, backend, joined)
  } catch (e) {
    console.error('[vault] addGitHubVaultOAuth failed:', e)
    notifyError('Could not connect GitHub repository', e)
  }
}

/**
 * Re-authenticate an existing GitHub vault after a fresh "Sign in with
 * GitHub" round trip, without touching its id — so Dexie rows, favourites,
 * prefs, URLs and any unpushed local edits all survive, unlike
 * remove-and-re-add, which calls `cacheDeleteAll` and destroys them.
 *
 * The caller (`auth/callback`) must already have confirmed that this vault's
 * `owner/repo` is in `fetchInstalledRepos(tokens.accessToken)` — that is what
 * stops a sign-in as a *different* GitHub account from writing that
 * account's tokens onto this vault. This function trusts that check rather
 * than repeating it, which would mean a second, redundant GitHub call.
 */
export async function reauthGitHubVault(vaultId: string, tokens: OAuthTokens): Promise<void> {
  const ref = getVaults().find(v => v.id === vaultId)
  if (!ref || ref.kind !== 'github') return

  await credentialsSave(vaultId, tokens)

  unmountBackend(vaultId)
  const { GitHubBackend } = await import('./githubBackend')
  const backend = new GitHubBackend(vaultId, ref.name, { ...ref.github, token: tokens.accessToken })
  mountBackend(backend)
  setVaultSync(vaultId, { needsAttention: null })
  await loadVaultContent(backend)
}

/**
 * Register a calendar subscription.
 *
 * The feed is fetched once before anything is persisted, so a typo'd or
 * unreachable URL fails here — in the wizard, where it is still cheap to
 * correct — rather than producing a permanently empty vault. `previewIcalFeed`
 * has usually already done this a moment earlier, and `IcalBackend` memoizes,
 * so the check normally costs nothing.
 */
export async function addIcalVault(feedUrl: string, name: string): Promise<ConnectedVault | undefined> {
  try {
    await cacheInit()
    const id = newVaultId(name, await takenVaultIds())

    const { IcalBackend } = await import('./icalBackend')
    const backend = new IcalBackend(id, name, feedUrl)
    if (await backend.ensurePermission(true) !== 'granted') {
      notify(`Could not read the calendar at that address. Check the URL and your connection.`)
      return
    }

    const ref: IcalVaultRef = { id, name, kind: 'ical', ical: { url: feedUrl } }
    return await registerAndMount(ref, backend)
  } catch (e) {
    console.error('[vault] addIcalVault failed:', e)
    notifyError('Could not add calendar subscription', e)
  }
}

/**
 * Unregister a vault: unmount its backend, drop its layer and its sync state,
 * clear its credential, and delete its cache rows.
 *
 * Unmount before anything else. A reconcile started by the scheduler can still
 * be in flight, and `reconcileWithBackend` re-checks `getBackend(vaultId)`
 * before merging — so removing the backend first is what stops a late-landing
 * cycle from resurrecting the layer this is about to drop.
 *
 * The Tutorial vault is never in the persisted list this walks — it goes
 * through `removeExampleVault` instead, which the id check below dispatches
 * to first.
 */
export async function removeVault(id: string): Promise<void> {
  try {
    if (id === EXAMPLE_REF.id) {
      await removeExampleVault()
      return
    }

    const existing = await vaultRefsLoad()
    const ref      = existing.find(r => r.id === id)
    if (!ref) return

    dropVault(id)

    await vaultKindOps(ref).cleanup(id, existing)

    await cacheDeleteAll(id)
    await updateVaultRefs(current => current.filter(r => r.id !== id))
    emitVaultChanged({ contentReplaced: true })
  } catch (e) {
    console.error('[vault] removeVault failed:', e)
    notifyError('Could not remove folder or calendar', e)
  }
}
