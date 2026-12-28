// ── MERIDIAN DOMAIN TYPES ────────────────────────────────────────────────────

import type { FileConvention, EntryKey, RawScalar } from '@/fileIO'

/**
 * A calendar event left out of a subscription or import because its RRULE has
 * no `Repeat` form: enough to tell the user which, and why. Here rather than in
 * `storage/` because the store's `VaultSyncStatus` carries a subscription's list.
 */
export interface SkippedEvent {
  uid:   string
  title: string
  rrule: string
}

export type Priority = 'high' | 'medium' | 'low'

export type Weekday = 'mo' | 'tu' | 'we' | 'th' | 'fr' | 'sa' | 'su'

// ── Repeat ───────────────────────────────────────────────────────────────────

/**
 * `until.time` (`HH:mm`, viewer-local) names an instant within `until.date` and
 * is only meaningful alongside it — `date` bounds the series inclusive of the
 * entire day; `date` + `time` bounds it at that instant.
 */
type RepeatEnd =
  | { type: 'until'; date?: string; time?: string }
  | { type: 'count'; occurrences: number }

/**
 * `bymonth` holds calendar month numbers, 1–12. It *expands* a yearly repeat
 * into the months it names and *limits* every finer frequency to them, which
 * is RFC 5545 §3.3.10's own split; `model/expansion.ts` is where that is
 * carried out and where the per-month reading of `bysetpos` is argued.
 *
 * `wkst` (weekly only) names which weekday opens each 7-day window — RFC
 * 5545's `WKST`. Absent, a weekly window opens on the *anchor's* own weekday
 * instead, which is what every file written before this field existed already
 * means and what keeps meaning unchanged for `interval: 1` regardless (see
 * `model/expansion.ts`'s weekly branch of `matchesInPeriod`). Only
 * `interval >= 2` combined with `byweekday` can tell the two apart.
 */
export type Repeat =
  | { type: 'schedule'; freq: 'daily' | 'weekly' | 'monthly' | 'yearly'; byweekday?: Weekday[]; bymonthday?: number[]; bymonth?: number[]; bysetpos?: number | number[]; interval?: number; wkst?: Weekday; end?: RepeatEnd }
  | { type: 'after_completion'; interval: string; end?: RepeatEnd }

// ── Metadata types ────────────────────────────────────────────────────────────

/**
 * File-level fields — persisted at the frontmatter root; shared by all
 * occurrences in the file. `body` is markdown, not YAML frontmatter.
 * Stored in the roots map (Map<EntryKey, FileMetadata>), not on StoreItems.
 */
export interface FileMetadata {
  title: string
  tags:  string[]
  items: string[]
  body?: string
  /**
   * True when the entry is archived — hidden from every calendar surface and
   * search, but still resolvable via `[[wikilink]]`, reachable at its own
   * route, and shown wherever it is already linked. See GLOSSARY.md
   * `archived` for the full rule and `occView.ts`'s `isArchived` for the
   * shared predicate over this field.
   *
   * `false` is a legal, hand-written value and must keep round-tripping, so
   * this is never "fixed" to a required field with a `false` default —
   * unarchiving clears the key (`undefined`) rather than writing `false`. See
   * `absentFieldValue` in `model/fieldRegistry.ts`: `archived` is not
   * `required`, so its absent-value default is `undefined`, not `false` —
   * only an absent key round-trips to omission, a written `false` does not.
   */
  archived?: boolean
  /**
   * The day the entry was archived (`YYYY-MM-DD`), which auto-delete counts
   * from. Written and removed together with `archived` (`setArchived`). An
   * archived entry without a readable one is never auto-deleted; anything but a
   * real day is not typed here but round-trips through `extra`.
   */
  archivedAt?: string
  /**
   * `'keep'` exempts the entry from the retention sweep (`retentionSweep`):
   * it is neither auto-archived nor, once archived, auto-deleted.
   * Absent means the default; choosing "Archive" removes the key. Any other
   * value is not typed here but round-trips through `extra`
   * (`malformedKnownFields`). Deliberately not `archived: false`, which is
   * documented as equivalent to an absent key.
   */
  retention?: 'keep'
  /**
   * Which vault this file came from. Runtime-only, never serialized — in the
   * same family as `fileConvention` below, and likewise absent from
   * `INLINE_FIELDS` (model/fieldRegistry.ts), so `collapseToYaml` never emits
   * it. Present here rather than only inside the map key because
   * `AppMetadata` spreads the root into every expanded occurrence
   * (`joinFileMeta`), which is what gives every `Occurrence` its vault for
   * free — no change to the expansion engine or to any view's data plumbing.
   */
  vaultId:  string
  /**
   * The bare, file-level slug — what `[[wikilinks]]` and the URL carry, and
   * the other half of the map key. Kept beside `vaultId` for the same reason:
   * every occurrence needs it for display and routing, and digging it back
   * out of the key at each call site is how the two slug-shaped strings get
   * confused again.
   */
  fileSlug: string
  /**
   * Frontmatter keys the model has no name for, kept verbatim so a save never
   * deletes hand-authored data. Owned by the file root ONLY when the root node
   * is not itself an item — see `nodeIsItem` in model/storeItems.ts.
   */
  extra?: Record<string, unknown>
  /**
   * The exact characters this node's *typed* fields were written with, keyed by
   * field name — so an untouched `title: "yes"` keeps its quotes instead of
   * coming back as the bare `yes` a YAML 1.1 reader would call `true`
   * (data-integrity survey, finding #6).
   *
   * Only ever consulted on emission, and only while it still agrees with the
   * typed value: `collapse.ts`'s `authoredOrTyped` prefers the source when the
   * two still parse alike, and silently drops it the moment an edit moves the
   * value. That is what makes this a *formatting* record rather than a second
   * copy of the data — nothing reads it to learn what a field holds, so it can
   * never disagree with the field itself.
   *
   * Unknown keys are not here: their raw values live in `extra`, which is
   * carried through the pipeline verbatim to begin with. Carried forward
   * across edits like `extra` and `fileConvention` — see `editedEntry`.
   */
  sources?: Record<string, RawScalar>
  /**
   * The source file's line-ending / trailing-newline convention, captured at
   * parse time so a save doesn't rewrite every `\r` just because one field
   * changed (data-integrity survey, finding #8). `undefined` for a
   * freshly-created entry with no source file yet — `saveFile` then falls
   * back to `DEFAULT_FILE_CONVENTION`. Never user-editable, so it is carried
   * forward across edits the same way `extra` is — see `editedEntry` in
   * `storeOps.ts`; forgetting to would silently revert the file to LF the
   * moment the user makes their first edit through the app.
   */
  fileConvention?: FileConvention
}

/**
 * The half of `FileMetadata` a parse can derive from the file's own bytes.
 * `vaultId`/`fileSlug`/`fileConvention` are provenance the *caller* supplies
 * (it knows which vault and path it read from), so the parser returns this
 * narrower type and `parseToStoreItems` completes it — making an omission a
 * compile error rather than a silently vault-less root.
 */
export type FileFields = Omit<FileMetadata, 'vaultId' | 'fileSlug' | 'fileConvention'>

/** People who are together elsewhere while the event or dated task happens. */
export interface MeanwhileGroup {
  title?:       string
  participants: string[]
  /**
   * What the two fields above can't give back on a save: keys the model has no
   * name for, and a `title`/`participants` whose authored form differs from its
   * typed one (`title: 2024`). These win on emission, so code that writes one of
   * the two typed fields must drop it from here.
   */
  extra?:       Record<string, unknown>
}

/**
 * Occurrence-level fields — persisted per series or occurrence.
 * Raw store items (StoreItem) carry this type; it has no file-level fields.
 */
export interface OccurrenceMetadata {
  done?:        boolean
  participants: string[]
  /** `[]` is "no groups", which an override can say against its series; absent inherits. */
  meanwhile?:   MeanwhileGroup[]
  priority?:    Priority
  duration?:    string
  timezone?:    string
  /** Unknown frontmatter keys for this node — see FileMetadata.extra. */
  extra?:       Record<string, unknown>
  /** Authored source for this node's typed fields — see FileMetadata.sources. */
  sources?:     Record<string, RawScalar>
}

/** Fields never persisted to YAML — computed at runtime or used only by the UI. */
interface ExtendedMetadata {
  jsTime?: Date    // computed from date+time; undefined in raw store items
}

/**
 * Full metadata on an EXPANDED occurrence (file-level joined back from roots).
 * Raw store items carry OccurrenceMetadata only; AppMetadata only appears after
 * expandRange has joined the file-level fields.
 */
/*
 * `extra` is Omit-ted from the file half deliberately: joinFileMeta spreads the
 * root under the occurrence metadata, so without this an occurrence carrying no
 * extras of its own would inherit the FILE's extras — and the edit path would
 * then write them back as occurrence-level keys, emitting them twice.
 * AppMetadata.extra is always the occurrence bag. `sources` is Omit-ted for
 * the same reason and reads the same way.
 */
export type AppMetadata = OccurrenceMetadata & Omit<FileMetadata, 'extra' | 'sources'> & ExtendedMetadata

// ── Expansion model types ─────────────────────────────────────────────────────

/**
 * A concrete resolved occurrence (single point in time).
 * `T` is the metadata type defined by the caller.
 */
export interface OccurrenceEntry<T = Record<string, unknown>> {
  date:      string                    // YYYY-MM-DD
  time:      string | null             // HH:mm or null
  source:    'generated' | 'explicit'
  entryKey:  EntryKey                  // vault-qualified identity of the source file
  id:        string                    // stable UUID — carried from the store item or memoised by logical key
  ownerId?:  string                    // UUID of parent RepeatPattern (undefined for standalone)
  excluded?: boolean                   // exclusion override: suppresses a generated occurrence
  noTime?:   boolean                   // stored override with `time: null`: no time, where a null `time` alone inherits the series'
  metadata:  T
}

/**
 * A recurring series node — produces OccurrenceEntry values via expansion.
 * `T` is the metadata type defined by the caller.
 */
export interface RepeatPattern<T = Record<string, unknown>> {
  date:      string
  time:      string | null
  repeat:    Repeat
  entryKey:  EntryKey
  id:        string                    // own UUID
  // No ownerId — RepeatPatterns are flat siblings, never nested in the store
  metadata:  T
}

// ── Store types ───────────────────────────────────────────────────────────────

/**
 * Raw store items carry OccurrenceMetadata (no file-level fields).
 * File-level identity (title/tags/items/body) lives in the roots map.
 */
export type StoreSeries = RepeatPattern<OccurrenceMetadata>
export type StoreOcc    = OccurrenceEntry<OccurrenceMetadata>
export type StoreItem   = StoreSeries | StoreOcc

/** keyed by EntryKey — the same slug in two vaults is two distinct entries */
export type Roots = Map<EntryKey, FileMetadata>

/**
 * One entry: its file-level fields and the occurrences that share its key,
 * as a single object rather than two halves in two unrelated collections.
 *
 * An entry *is* the pair. Keeping them in one object is what stops "update the
 * root, then match no item" from being a two-line slip that type-checks — the
 * failure that once produced a root with no occurrences, invisible in search
 * and never written to disk.
 *
 * `items` is non-empty by construction: the parse boundary
 * (`parseToStoreItems`) always yields at least one item for any file it can
 * read at all, and a file it cannot read routes to `unreadableFiles`, which
 * holds neither a root nor items.
 */
export interface Entry {
  key:   EntryKey
  root:  FileMetadata
  /**
   * Non-empty by construction: `{ root, items: [] }` does not compile.
   *
   * That is the point of the tuple rather than an array. The bug this whole
   * shape exists for — an entry with file-level fields and no occurrences,
   * invisible in search and never written to disk — becomes unrepresentable
   * rather than merely tested for, and the branches that used to cope with it
   * become dead code.
   *
   * The invariant holds at the two places an entry is born:
   * `parseToStoreItems` always yields at least one item for any file it can
   * read (a file it cannot read routes to `unreadableFiles`, which holds
   * neither a root nor items), and `applyNew` creates the entry's first item
   * in the same expression as its root.
   */
  items: [StoreItem, ...StoreItem[]]
}

/** Every entry across every registered vault, keyed the way the app keys them. */
export type Entries = Map<EntryKey, Entry>

export function isSeries(item: StoreItem): item is StoreSeries {
  return 'repeat' in item
}

// ── Occurrence ───────────────────────────────────────────────────────────────

/**
 * An expanded occurrence produced by expandRange.
 * Carries AppMetadata (OccurrenceMetadata + FileMetadata joined in).
 */
export type Occurrence = OccurrenceEntry<AppMetadata> & {
  /**
   * What to show instead of the same fields in `metadata`, when the people
   * filter shows the event from a `meanwhile` group's side. Display only:
   * read it through `shownAs` (occView.ts). `metadata` stays what the file
   * says, so an action on this occurrence can't save the wrong title.
   */
  seenAs?: Pick<AppMetadata, 'title' | 'participants' | 'meanwhile'>
}
export type EditScope = 'single' | 'future' | 'all' | 'add'
const EDIT_SCOPES: EditScope[] = ['single', 'future', 'all', 'add']
export function isEditScope(s: unknown): s is EditScope {
  return typeof s === 'string' && (EDIT_SCOPES as string[]).includes(s)
}

// ── Occurrence helpers ────────────────────────────────────────────────────────

/**
 * True when `i` is a standalone OccurrenceEntry — i.e. not a series and not an
 * override child of one. Use this wherever you need to distinguish standalones
 * from series overrides without reaching for an ad-hoc `ownerId` cast.
 */
export function isStandaloneOcc(i: StoreItem): i is StoreOcc {
  return !isSeries(i) && !(i).ownerId
}

/**
 * True when an item/occurrence is a tracked task — i.e. its `done` field is
 * present (not undefined). This is a presence check, not truthiness: a task
 * with `done: false` is still tracked. Do not simplify to `!!done`.
 */
export function isTracked(item: { metadata: { done?: boolean } } | null | undefined): boolean {
  return item?.metadata.done !== undefined
}

// ── Dialog / Editor helpers ───────────────────────────────────────────────────

export interface Scheduled {
  date: string
  time: string
}
