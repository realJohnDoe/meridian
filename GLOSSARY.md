# Glossary

Meridian's ubiquitous language: the ~35 terms that carry domain meaning, and
which word to reach for when two are close enough to confuse.

## How to use (and extend) this file

**This is an index, not an encyclopedia.** Each entry is one sentence of
orientation plus a pointer to the authoritative definition in code. The
definition itself lives at the symbol — usually as a doc comment in
`src/types.ts` or `src/model/AGENTS.md` — and is *not* restated here.

That constraint is load-bearing. `src/glossary.test.ts` asserts every symbol
named below still resolves, which is only checkable because entries name
symbols rather than describe behaviour. A rename that misses this file fails
the test suite. Two rules follow:

- **Never restate behaviour here.** If you want to explain *how* something
  works, put it beside the code. This file says which term to use and where to
  look, nothing more.
- **Pointers name a file and symbols, never line numbers.** Line numbers drift
  on every edit above them; a symbol name drifts only on rename, which is
  exactly the event worth catching.

Entry format — pointers come last, one line per file:

```
### term
One sentence of orientation.
→ `relative/path.ts` · `symbolA`, `symbolB`
```

An entry that contrasts things living in different files carries one pointer
line each (see *occurrence renderers*), which is how a disambiguation entry
gets every side of the contrast checked rather than just the first.

---

## Identity

### EntryKey
An entry's vault-qualified identity, `vaultId::fileSlug`. Branded, so the
compiler rejects a bare slug passed where one of these belongs.
→ `fileIO.ts` · `EntryKey`, `entryKey`, `parseEntryKey`

### fileSlug
The bare, file-level slug — what `[[wikilinks]]` and the URL carry, and the
second half of an `EntryKey`. Not unique on its own: the same slug in two
vaults is two distinct entries.
→ `fileIO.ts` · `keySlug`, `titleToSlug`

### slug (avoid)
Ambiguous — it has meant both `fileSlug` and `EntryKey` since the EntryKey
migration. Always write `fileSlug` or `entryKey`; never bare `slug`.
→ `types.ts` · `FileMetadata`

### path
A backend-relative file path (`notes/foo.md`). Storage-layer vocabulary only —
above `storage/` an entry is identified by its `EntryKey`.
→ `fileIO.ts` · `pathToKey`, `keyToPath`

---

## Vaults and backends

### Vault
One registered source of entries. Registered *is* mounted: every vault syncs
and contributes a layer. There is deliberately no "active vault". The UI never
says "vault": it says "folder", or "calendar" for a subscription.
→ `vaultRef.ts` · `VaultRef`, `VaultKind`

### VaultLayer
One vault's slice of the store's `Entries`, derived on demand rather than stored.
→ `store.ts` · `VaultLayer`, `vaultLayer`

### Entry / Entries
One entry as a single object — its `key`, its `root`, and the non-empty `items`
sharing that key. `Entries` is the whole store, keyed by `EntryKey`; it is the
store's single stored form, and `items`/`roots` are derived from it.
→ `types.ts` · `Entry`, `Entries`

### Roots
`Map<EntryKey, FileMetadata>` — file-level metadata for every entry. A view
derived from `Entries`, not a stored collection of its own.
→ `types.ts` · `Roots`, `FileMetadata`

### StorageBackend
The per-vault I/O interface (local FS, GitHub, iCal, example, device). Five
real implementations.
→ `storage/backend.ts` · `StorageBackend`, `RawFile`

### mounted
A backend present in the registry and syncing. Synonymous with "registered" —
they are the same state, not two.
→ `storage/backends.ts` · `mountBackend`, `getBackend`

### hasRemote vs readOnly
Two different questions. `readOnly` gates whether writes are pushed;
`hasRemote` gates whether there is anything to poll. The Tutorial vault is
read-only with no remote; an iCal feed is read-only *with* one; the device
vault is writable with no remote.
→ `storage/backend.ts` · `StorageBackend`

### device vault
Entries kept only in this browser, registered by the app while no folder is
connected or while it still holds entries. The UI calls it "On this device".
→ `vaultRef.ts` · `DEVICE_REF`
→ `storage/vaultRegistry.ts` · `publishVaults`

### writable vs folder
`isWritableVault` asks whether a vault accepts writes, `isFolderVault` whether
it is a folder the user can choose. Only the device vault is one and not the
other.
→ `vaultRef.ts` · `isWritableVault`, `isFolderVault`

### retentionDays
Per-vault auto-archive threshold, in days. An entry archives once every item
is finished (see `archived` below) and its file's `lastModified` is older
than this, unless it is set to `retention: keep` (see `retention` below).
`undefined` means the sweep is off. Folders only.
→ `vaultRef.ts` · `VaultRefBase`
→ `storage/retentionSweep.ts` · `sweepRetention`, `readArchiveDate`

### deleteAfterDays
Per-vault auto-delete threshold, in days: the sweep deletes an archived entry
this long after its `archivedAt`, unless it is set to `retention: keep`.
`undefined` means off; independent of `retentionDays`. Folders only.
→ `vaultRef.ts` · `VaultRefBase`
→ `model/retention.ts` · `archivedFate`

### needsAttention
Replaces the boolean `needsReconnect`: null, or which of four actionable
states a vault is in (`fs-permission`, `reauth`, `access`, `config`) plus a
message, so the UI can render more than one row shape instead of a flag.
→ `store.ts` · `VaultAttention`, `AttentionKind`

### subscribe vs import vs move in
Three ways an `.ics` calendar reaches Meridian; two of them keep it. A
**subscription** is an iCal vault: its entries are re-synthesized from the
feed on every refresh, are `readOnly`, and vanish with the vault. An
**import** runs the same converter once into a *writable* vault, where the
results are ordinary editable files matched on the source event's `uid` if
imported again. **Moving in** is that same import sourced from a mounted
subscription rather than a file, so the events become the user's copy and the
subscription can be dropped.
→ `storage/ical/icsImport.ts` · `planEntryImport`, `planIcsImport`, `vaultImportCandidates`

### view-only vs sandbox
UI access modes, deliberately not called "read-only" so they can never be
confused with the backend flag above. `sandbox` is the Tutorial vault (full
edit UI, writes to its own notes discarded); `view-only` is a subscription (no edit
affordances).
→ `hooks/useEntryAccess.ts` · `EntryAccess`, `useEntryAccess`

---

## An entry and its parts

### Entry
One Markdown file in a vault — the aggregate. Its file-level fields live in
`FileMetadata`, its schedule in one or more `StoreItem`s.
→ `types.ts` · `FileMetadata`

### items (disambiguation)
Two unrelated meanings. `FileMetadata.items` is a **frontmatter checklist**
(`string[]`). `StoreItem[]` / `store.items` is the **parsed store records**.
→ `types.ts` · `FileMetadata`, `StoreItem`

### extra
Frontmatter keys the model has no name for, carried verbatim so a save never
deletes hand-authored data. Owned per node — by the file root *or* by an item,
never both.
→ `types.ts` · `FileMetadata`, `OccurrenceMetadata`

### fileConvention
The source file's line-ending / trailing-newline convention, captured at parse
time so a save doesn't rewrite every `\r` because one field changed.
→ `fileIO.ts` · `FileConvention`

### RawScalar
One frontmatter leaf as its file spelled it — the source characters and quoting
style beside the value they parse to — so a save reproduces the spelling instead
of re-deriving it. Only present where the plain value would lose something.
→ `fileIO.ts` · `RawScalar`, `isRawScalar`, `rawScalarValue`, `rawScalarTag`

### sources
The authored spelling of a node's *typed* fields, keyed by field name. Read only
on emission, and only while it still agrees with the typed value — so an edited
field discards its own. Unknown keys don't appear here; theirs ride in `extra`.
→ `types.ts` · `FileMetadata`, `OccurrenceMetadata`
→ `model/collapse.ts` · `authoredOrTyped`

### retention
A file-level field. `keep` exempts the entry from auto-archive and auto-delete;
absent is the default (`retentionDays` and `deleteAfterDays` apply). Unarchiving
sets it when the vault's auto-archive is on; otherwise it is set from the banner
a finished or archived entry shows in the editor. Unrecognised values round-trip
through `extra`. Not `archived: false`.
→ `types.ts` · `FileMetadata`
→ `model/storeOps.ts` · `setRetention`

### archivedAt
A file-level `YYYY-MM-DD`: the day the entry was archived, written and removed
together with `archived`. Without a readable one the entry is never auto-deleted.
→ `types.ts` · `FileMetadata`
→ `model/storeOps.ts` · `setArchived`

### archived
A file-level flag hiding the entry from every calendar surface and search. An
already-existing pointer to it — a `[[wikilink]]`, its own route, a listed-on
chip — still works; only *offering* it as a new link candidate is suppressed.
`false` is a distinct, hand-writable value, never conflated with "key absent".
→ `types.ts` · `FileMetadata`
→ `occView.ts` · `isArchived`

---

## Store records

### StoreItem
A parsed, unexpanded record: either a `StoreSeries` (recurring) or a
`StoreOcc` (single). Carries occurrence-level metadata only — no file-level
fields.
→ `types.ts` · `StoreItem`, `StoreSeries`, `StoreOcc`

### series
A recurring rule that generates occurrences. Stored flat, never nested.
→ `types.ts` · `RepeatPattern`, `isSeries`

### standalone
A single dated occurrence that is neither a series nor an override child of
one.
→ `types.ts` · `isStandaloneOcc`

### override
A stored child of a series that replaces the generated occurrence on one date.
Also called an *instance* in YAML (`instances:`) and in `model/AGENTS.md`.
→ `model/storeOps.ts` · `upsertOverride`, `findSeries`

### exclusion
An override that suppresses a generated occurrence rather than replacing it.
Metadata written on it survives.
→ `model/storeOps.ts` · `excludeOccurrence`

### meanwhile
Groups of people who are together elsewhere while an event or dated task
happens; its own people stay in `participants`. A group has no time of its own.
→ `types.ts` · `MeanwhileGroup`, `OccurrenceMetadata`
→ `format.ts` · `fmtMeanwhileGroup`

### seenAs
The title, people and groups shown for an occurrence when the people filter
leaves only one of its `meanwhile` groups: "With Mia" instead of "Karate".
→ `types.ts` · `Occurrence`
→ `calendar/seenBy.ts` · `seenBy`
→ `occView.ts` · `shownAs`

### tracked
An item whose `done` field is *present* — i.e. a task. A presence check, not
truthiness: `done: false` is still tracked.
→ `types.ts` · `isTracked`

---

## Generated values

### Occurrence
A concrete, dated occurrence produced by expansion, with file-level metadata
joined in. This is what every view renders.
→ `types.ts` · `Occurrence`, `OccurrenceEntry`

### AppMetadata
An expanded occurrence's metadata: occurrence-level fields plus the file-level
ones joined from `roots`. Raw store items never carry this.
→ `types.ts` · `AppMetadata`, `OccurrenceMetadata`

### OccState
What an occurrence *is* (`task-p1`, `event-past`, `done`, …) — one domain word
per state, derived from occurrence data. Says nothing about which color source
paints it; that is `OccTone`.
→ `occView.ts` · `OccState`, `occState`, `occKind`

### OccHue
The six palette swatches an active occurrence can be painted with, plus
`neutral` for one with no color to show. Named after the palette tokens rather
than the domain because both color sources land here — `VaultColor`'s values
are aliases of these same tokens (`VAULT_HUE`).
→ `occView.ts` · `OccHue`, `typeHue`, `VAULT_HUE`, `HUE_ORDER`

### OccTone
How an occurrence is *painted*: an `OccHue`, or the `past`/`done` treatment,
which wins over any hue in either color mode.
→ `occView.ts` · `OccTone`

### colorBy
The device preference choosing which source picks an occurrence's color — its
type/priority, or its vault. Set explicitly in Settings; nothing switches it
automatically.
→ `occView.ts` · `OccColorBy`
→ `store.ts` · `MeridianStore`

### OccPainter
`colorBy` plus the vault list, bound into the three things a view needs per
occurrence: its tone, its hue (dots, which outlive `done`), and its one chip —
the vault's name when coloring by type (none for the default vault), the priority
when coloring by vault.
Built once per view because every call site is a loop, where a hook cannot go.
→ `occView.ts` · `OccPainter`, `makeOccPainter`, `OccChip`
→ `hooks/useOccPainter.ts` · `useOccPainter`

### day dots
The mini-calendar's per-day color dots, one per distinct `OccHue`. Painted from
the painter's *hue*, not its tone: `occState()` collapses every completed task
to `'done'`, which would lose the priority a completed task's dot still needs.
→ `calendar/dayDots.ts` · `dayDotsFor`

---

## Domain operations

### expansion
Turning stored series and standalones into concrete dated `Occurrence`s within
a window. Inverse of collapse.
→ `model/expansion.ts` · `expandRange`, `expandWithMultiday`

### collapse
Turning store records back into the most compact YAML that round-trips to the
same state. Inverse of expansion.
→ `model/collapse.ts` · `collapseToYaml`

### inheritance
Loading-direction propagation of a `defaults:` block down into children,
producing a tree where every node carries resolved values. Field-agnostic.
→ `model/inheritance.ts` · `buildEffectiveTree`, `EffectiveNode`

### hoisting
The saving-direction inverse of inheritance: lifting fields shared by all items
back into a `defaults:` block.
→ `model/collapse.ts` · `computeSharedFields`, `serializeChildren`

### EditScope
Which occurrences an editor save applies to: `single`, `future`, `all`, or
`add`.
→ `types.ts` · `EditScope`, `isEditScope`

### draft
An editor session for an entry that has no file yet. Its `draftId` is stamped
on the item its first save creates, so a later save — or a later visit to the
same `/entry/new` history entry — upserts onto that file instead of creating a
second one beside it.
→ `model/storeOps.ts` · `draftEntryKey`, `newEntryKey`

### wikilink
A `[[slug]]` reference. Resolution is **per vault** — files store a bare slug,
so resolving one needs the linking file's `vaultId`.
→ `wikilinks.ts` · `resolveWikilink`, `buildResolveIndex`

### backlink
The reverse index of wikilinks: target `EntryKey` → the keys that link to it.
Surfaced in the UI as "listed on".
→ `fileOccurrence.ts` · `buildBacklinkIndex`

---

## Sync and durability

### reconcile
Comparing a backend's current state against the cache and folding the
differences into the store.
→ `storage/sync.ts` · `reconcileWithBackend`, `planReconcile`
→ `storage/syncScheduler.ts` · `syncToBackend`, `autoSyncTick`

### dirty
A cached entry with local edits not yet pushed. Counted per vault for the sync
indicator.
→ `storage/cache/files.ts` · `cacheDirtyCount`

### unreadable file
A file whose frontmatter Meridian refuses to parse — a broken YAML document, or
a structural key (`date`, `time`, `repeat`, `excluded`, `instances`,
`defaults`) written in a shape the model cannot read. It holds neither a root
nor items, is named to the user in a toast and in the sync panel, and is never
written back, so its bytes survive exactly as typed. Refusing is the *safe*
outcome: the alternative to reading a schedule is guessing one.
→ `storeBridge.ts` · `getUnreadableFiles`
→ `storage/parseReport.ts` · `parseFiles`, `reportParseFailures`
→ `model/fieldRegistry.ts` · `structuralShapeErrors`

### listed keys
Every key a vault's backend reported on its last listing, pulled or not — the
answer to "which slugs does this vault already own", which `entries` (what has
been *read*) only approximates. Reserved against new entries and moves.
→ `storage/sync.ts` · `publishListing`
→ `storeBridge.ts` · `setVaultListedKeys`, `getSlugSnapshot`
→ `model/storeOps.ts` · `slugTaken`, `freeEntryKey`

### ConflictError
Raised when a compare-and-swap write loses — the backend's version token no
longer matches what the writer saw.
→ `storage/conflictError.ts` · `ConflictError`

### lastModified
The retention sweep's age signal — a real "when did this file's bytes last
change", from the backend rather than the device. FS: `File.lastModified`.
GitHub: a commit's `committedDate`, batch-backfilled on `readAll()` and
otherwise stamped to "now" on an incremental pull. Absent means unknown, and
unknown never archives.
→ `storage/backend.ts` · `RawFile`
→ `storage/cache/db.ts` · `DexieFileRow`

### base version / base content
Two halves of the same ancestor, on one cache record with a change still
pending. The **base version** is the backend's opaque token (GitHub blob SHA,
FS content hash) — enough to detect that the remote drifted. The **base
content** is the file at that token — enough to work out *what* each side
changed, which is what a three-way merge needs and a version token alone can
never supply, and what a version-less tombstone compares the path against
before deleting it. Kept on dirty records and tombstones; never on a clean
one, whose content is its own ancestor.
→ `storage/cache/db.ts` · `DexieFileRow`

### merge / conflict copy
The two outcomes of a genuine divergence, in that order. A **merge** combines
both sides when they touched different things (one reschedules, the other
writes the description) and is silent — nothing was lost. A **conflict copy**
is the fallback when they touched the same thing: the remote keeps the path,
the local content lands beside it under a timestamped name, and the user is
told. A merge needs a base content to work from; without one, every divergence
is a conflict copy.
→ `model/merge.ts` · `mergeFileContent`
→ `storage/conflictName.ts` · `conflictPath`

### touched fields
The fields an editor actually changed, as opposed to the eleven it is showing.
A save writes only these, leaving the rest at whatever the store holds by then
— the others are derived from the store rather than held, so writing them all
would revert anything that moved underneath. Recorded as the user changes them,
each alongside the value the store held at the time (`storeWas`), which is what
the drift conflict below is measured against.
→ `editor/edits.ts` · `Edits`, `foldEdits`
→ `editor/save.ts` · `widenEdits`

### second view / live reload
A **second view** is another window onto the same vault on the same device — a
second tab, or the installed PWA — sharing one IndexedDB but not one in-memory
store, which is why it is not a second *device* and its divergence is not
caught by the compare-and-swap. Every cache write that changes content is
announced on a channel, and the views that hear re-read those rows into their
own store: the **live reload**. An open editor shows whatever arrives for the
fields its user has not touched, because it derives those from the store on
every render; the ones both sides moved are the drift conflict below.
→ `storage/cache/broadcast.ts` · `publishCacheChange`, `onCacheChange`
→ `storage/crossTabSync.ts` · `startCrossTabSync`
→ `editor/save.ts` · `storeView`

### drift conflict
The editor-level counterpart of a conflict copy: a field the user is editing
that the store has moved off the value it held when they started, to something
that is not where they were taking it. The user's version is the one written
(`touched fields` decides that) and they are told which fields it happened to —
the only signal that the other side's edit existed at all. It takes a second
writer by construction, so with one it cannot fire.
→ `editor/edits.ts` · `contestedFields`, `Edits`
→ `editor/save.ts` · `reportContested`

### staged move / held delete
A cross-vault move, which cannot be one transaction across two vault layers and
two remotes, so it is ordered instead. The target's copy is made durable first;
the source's tombstone is staged — hiding the entry there immediately — but its
**held delete** is kept out of `pushDirty`'s outgoing set until the target's own
remote confirms the copy. The entry is therefore in exactly one remote
throughout, never both and never neither. If the target's copy turns out never
to have become durable, the move is abandoned and the held delete dropped.
→ `storage/cache/pendingMoves.ts` · `PendingMove`, `heldDeletePaths`
→ `storage/moveEntry.ts` · `moveEntityInCache`

### device move
Moving entries from the device vault into a folder, in one transaction rather
than staged, with the links between them intact.
→ `storage/deviceMove.ts` · `moveDeviceEntriesInCache`
→ `model/groupMove.ts` · `planGroupMove`

### persistence port
The indirection core edit code calls instead of `@/storage`, so `storeCommit`
and `occurrenceActions` don't depend on the storage layer. The adapter
registers the implementation at startup.
→ `persistencePort.ts` · `EntityPersistence`, `setEntityPersistence`

---

## View layer

Only the view names that are *not* self-explanatory: where two components look
like alternatives but aren't, or where the relationship between them is
invisible from the names. A component whose name already answers the question
(`SearchBar`, `VaultList`) is deliberately absent, and one whose subtlety
is already explained in its own header comment (`DayView`'s carousel seam,
`TimedBlock`'s badge gating) stays explained there.

### occurrence renderers
Three, chosen by context, all rendering the same `Occurrence`.
`OccurrenceCard` is the **list** renderer (agenda, search, unscheduled tasks, wikilink
popup); `OccurrencePill` is the **compact grid** renderer (month cells, all-day
strips); `TimedBlock` is the **timeline** renderer, placed by time geometry —
and it wraps `OccurrenceCard` rather than replacing it. Named for the one
thing it actually keys off (`!!o.time`), not for occurrence kind: a timed task
renders here too, not just events.
→ `components/OccurrenceCard.tsx` · `OccurrenceCard`
→ `calendar/OccurrencePill.tsx` · `OccurrencePill`
→ `calendar/TimedBlock.tsx` · `TimedBlock`

### MarkdownTaskCard
Despite the shape of the name, **not** a fourth occurrence renderer: it draws
one `FileMetadata.items` checklist line (`text` + `done`), which is the other
meaning of *items*. Its `onPromote` is what turns such a line into a real
entry.
→ `editor/MarkdownTaskCard.tsx` · `MarkdownTaskCard`

### View vs Pane / Grid
A `*View` is the swipeable carousel container; the `*Pane` or `*Grid` inside it
is one page's content. Holds uniformly — `DayView`→`DayPane`,
`WeekView`→`WeekPane`, `MonthView`→`MonthGrid`. Reach for the Pane/Grid when
changing what a day or month *shows*, the View when changing navigation
between them.
→ `calendar/DayView.tsx` · `DayView`
→ `calendar/DayPane.tsx` · `DayPane`
→ `calendar/MonthGrid.tsx` · `MonthGrid`

### week span
The days one page of the week view shows, and the step it pages by: the
calendar week from `sm` up, three days starting at the selected one on a phone.
→ `calendar/useWeekSpan.ts` · `useWeekSpan`, `WeekSpan`

### MonthStrip
Not a fourth term in the View/Pane/Grid family above, despite sitting beside
`MonthView`/`MonthGrid` in the same directory: it's the topbar's quick-nav
panel — a horizontally scrolling row of month chips, opened by tapping the
topbar label (`quickNavOpen`) and closed automatically on a view switch. This
is month view's own panel; day/week/agenda instead show `MiniMonth`.
→ `calendar/MonthStrip.tsx` · `MonthStrip`
→ `calendar/viewState.ts` · `useQuickNavOpen`, `toggleQuickNav`, `closeQuickNav`

### MiniMonth
Day/week/agenda's quick-nav panel — `MonthStrip`'s counterpart for those three
views: a dotted mini month grid (its own plain button grid, sharing
`monthGridCells`' date math with `MonthGrid` rather than a `react-day-picker`
`Calendar` — too heavy for a widget swiped continuously with several panes
mounted at once, see the file's own header comment) rather than a
horizontally scrolling strip. Tapping a day navigates day/week view to it, or
scrolls agenda to it; the grid's own caption arrows page its display only,
never the main view.
→ `calendar/MiniMonth.tsx` · `MiniMonth`
→ `calendar/monthGridCells.ts` · `monthGridCells`

### AgendaRow (disambiguation)
Two things in one directory, kept apart only by TypeScript's separate type and
value namespaces. The **type** is a row descriptor in the agenda's flat
virtualized list (`header` / `month` / `week` / `occ` / `day-empty` /
`overdue-group`); the **component** renders just the `occ` case.
→ `calendar/agendaSections.ts` · `AgendaRow`
→ `calendar/AgendaRow.tsx` · `AgendaRow`

### agenda chunk
A fixed 28-day span of the agenda, indexed off the epoch and aligned to week
starts, disjoint from its neighbours. The unit *both* of the agenda's
expansion and of its sectioning: a chunk's occurrences, day sections and
month/week divider rows are cached under its index, so a change costs the
chunks it touched rather than the whole window. Absolute, not
`agendaAnchor`-relative — a jump reuses every chunk still in range. Say
"chunk" only of the agenda; Month/Day/Week key their caches by *window*.
→ `calendar/agendaChunks.ts` · `CHUNK_DAYS`, `chunkIndexFor`, `chunkRange`, `agendaChunkRun`

### loaded run
The agenda chunk-index range actually expanded and rendered, as opposed to how
far forward it is *allowed* to grow (`EXPAND_FUTURE_DAYS`; backward is
unbounded). Session-scoped: seeds to three chunks around `agendaAnchor` on
mount, widens a chunk at a time as the user scrolls or presses "Load earlier",
and is capped so a long session doesn't accumulate it without bound.
→ `calendar/viewState.ts` · `useAgendaLoadedRun`, `growAgendaLoadedChunksForward`, `growAgendaLoadedChunksBackward`, `MAX_LOADED_CHUNKS`

### OverdueGroup
Every overdue occurrence of one series (or one standalone task) as a single
agenda row, keyed `ownerId ?? id` and carrying a representative occurrence, a
count and the oldest date. Built by its own expansion pass over the undone-task
items, independent of the agenda's window.
→ `calendar/overduePool.ts` · `OverdueGroup`, `computeOverduePool`

### ui/ vs primitives/
`components/ui/` mirrors the **shadcn registry** — only CLI-written files;
`components/primitives/` holds **our own** shared primitives. The split is
load-bearing for coverage, knip, and `shadcn diff`; see CLAUDE.md's *Directory
structure* for what each exemption keys off.
→ `components/primitives/icon-button.tsx` · `IconButton`

### visible viewport
The strip of the layout viewport not covered by an on-screen keyboard — `top`,
`height`, and the `keyboardInset` the keyboard eats. The one measurement every
keyboard-aware surface reads, reconciling three incompatible platform APIs.
→ `hooks/use-visual-viewport.ts` · `useVisibleViewport`, `useKeyboardInset`, `readVisibleViewport`

## Retired names

Renamed or removed. Listed so a stale doc, an old commit message, or a
months-old PR comment can be translated forward. `src/glossary.test.ts`
asserts none of these have come back.

| Retired | Now |
|---|---|
| `fileSlugItems` | `entryKeyItems` |
| `deleteByFileSlug` | `deleteByEntryKey` |
| `newEntrySlug` | `newEntryKey` |
| `parseYamlToStoreItems` | removed — use `parseToStoreItems` |
| `hoistSharedMetadata` | `computeSharedFields` |
| `activeVaultId` | `defaultVaultId` (plus the view filter and per-vault sync) |
| `participantFilter` | `hiddenParticipants` (inverted: hidden, not shown) |
| `needsReconnect` | `needsAttention` (a typed reason, not a boolean) |
| `updateRoot` | `editedEntry` (takes the entry's occurrences too, so a root can't be updated alone) |
| `rootOnlyOccurrence` | removed — `Entry['items']` is non-empty, so `fileOccurrenceMap` is total by construction |
| `useVisualViewportHeight` / `useVisualViewportOffsetTop` | `useVisibleViewport` (one snapshot, with the Firefox-Android fallback) |
| `useShellMode` / `ShellMode` | removed — `_app` and `_entry` each own their own layout chain, so nothing needs to release a shared one |
| `SettingsDialog` | removed — Settings is a route (`routes/_app.settings.*`), not a modal |
| `PAST_WINDOW_DAYS` / `FUTURE_WINDOW_DAYS` | split into the agenda's own forward ceiling (`EXPAND_FUTURE_DAYS`, `calendar/agendaChunks.ts`) and `OVERDUE_LOOKBACK_DAYS` (the overdue pass) |
| `EXPAND_PAST_DAYS` | removed — the agenda reaches arbitrarily far back, so backward growth has no ceiling to name |
| `minLoadableChunk` | removed — the backward counterpart of `maxLoadableChunk` had no bound left to compute |
| `WALK_PAST_DAYS` / `WALK_FUTURE_DAYS` | removed — the render walk covers exactly the chunks that were expanded (`agendaChunkRun`), so it is no longer a span of its own |
| `requestVaultSettings` / `onVaultSettingsRequested` | removed — a vault's settings screen has a URL, so callers link to it |
| `DotCategory` / `dotCategory` | `OccHue` (`occView.ts`), derived by `typeHue` or `OccPainter.hue` — the dots follow the `colorBy` preference now |
| `DOT_COLOR` | `HUE_SOLID` (`components/primitives/occurrence-variants.ts`) — one solid-fill table for bars, swatches and dots |
| `VAULT_COLOR_CHIP` | `HUE_CHIP` (keyed by `OccHue`, so priority chips and vault chips share one tint table) |
