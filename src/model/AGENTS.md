# src/model — Architecture boundaries

## Overview

This directory implements the data pipeline in three conceptually independent
stages:

```
YAML text
  ↓  fileIO.ts  (parse / serialise text ↔ plain objects)
  ↓  inheritance.ts  (defaults: propagation — field-agnostic)
  ↓  storeItems.ts  (EffectiveNode tree → flat StoreItem[])
  ↓  expansion.ts  (StoreItem[] → concrete Occurrence[] in a date window)
                                    ↑
                              storeOps.ts  (pure edits on StoreItem[])
                                    ↑
                              collapse.ts  (StoreItem[] → YAML object for saving)
```

---

## Files and responsibilities

### `nodeSchema.ts`
Zod schema and TypeScript type for `RawNode` — the unprocessed shape of a
parsed YAML file.  Pure data definition; no logic.

### `inheritance.ts`
**Field-agnostic inheritance engine.**

*Loading direction* (`defaults:` propagation):
- `buildEffectiveTree(node, parentDefaults?)` — walks a `RawNode` tree and
  merges every `defaults:` block into its children's `fields`, producing an
  `EffectiveNode` tree.  After this step there are no `defaults:` blocks left;
  every node carries its fully-resolved field values.  `childDefaults` on each
  node holds the accumulated context that will be passed to that node's own
  children (used by the expansion engine to seed generated occurrences).

*Saving direction* (YAML serialisation):
- `serializeRawNode(node)` — serialises a plain `RawNode` object to a YAML
  frontmatter string using the `yaml` library.  Key order: `defaults:` first
  (when present), then structural root fields, then `instances:`.

This file is **field-agnostic**: it never references domain field names.

### `storeItems.ts`
**Tree → flat store.**

Returns `ParseResult = { items: StoreItem[]; root: FileMetadata }` — items carry
only `OccurrenceMetadata` (no file-level fields); file-level identity is in `root`.

- `parseToStoreItems(path, content): ParseResult` — full parse pipeline:
  `yamlParse` → `structuralShapeErrors` → `buildEffectiveTree` →
  `effectiveNodeToStoreItems` + `buildRoot`. Throws for a file it cannot
  represent — an empty frontmatter block, or a structural key in a shape the
  model can't read — which routes it to `unreadableFiles`; see "A structural key
  has no bag" under Unknown-key preservation.
- `effectiveNodeToStoreItems(tree, fileSlug)` — walks an `EffectiveNode` tree and
  emits a flat `StoreItem[]` using `extractOccurrenceMetadata` (no file-level):
  - Series node (`repeat` present) → `RepeatPattern` + child `OccurrenceEntry`
    overrides.
  - Node with `date` but no `repeat` → standalone `OccurrenceEntry`.
  - Container node (no `date`, no `repeat`) → recurse into instances.
- `buildRoot(rawNode, body): FileMetadata` — extracts file-level metadata from
  the root node via `extractFileMetadata`.

### `dateUtils.ts`
**Date formatting and parsing helpers** — exported for UI and model use.

`fmtISO(d)`, `fmtMonth(d)`, `parseMonth(s)`, `fmtT(v)`, `parseDateString(s)`.

Internal (not exported): `toDate`, `addInterval`, `nodeDateTime`, `jsDateToSpec`
live in `expansion.ts` and are only used there.

### `duration.ts`
**Duration string parsing helpers** — exported for UI and model use.

`parseDurationDays(dur)` — whole-day count from a duration string, or null.
`parseDurationHours(dur)` — fractional-hour count from a duration string.

### `expansion.ts`
**Temporal expansion engine.**

*Model types*: `OccurrenceEntry<T>`, `RepeatPattern<T>`.

*Predicates*: `hasRepeat`, `treeHasOccurrences` (used by debug view).

*Multiday helpers*: `multidayDisplayTitle`.

*Internal engine*:
- `ExpandNode<M>` — structural fields the engine actually reads: `date`, `time`,
  `repeat`, `excluded`, `done`, `instances`. `metadata: M` is unconstrained
  pass-through — the engine never reads it. `done` and `excluded` are structural
  because they affect what gets generated; everything else is metadata.
- `ExpandedOcc<M>` — output of `expandNode`: same structural fields plus `jsTime`.
  No cast hacks needed at the `expandRange` boundary.
- `mergeNode<M>(parent, child)` — merges two `ExpandNode<M>`s; structural fields
  take the child's value when present; `metadata` is shallow-merged.
- `expandNode<M>(node, from, to)` — core recurrence engine; returns `ExpandedOcc<M>[]`.

**Boundary rule — everything reaching `expandNode` must come from the file.**
A recurrence rule has to mean the same thing on every device, so the engine's
inputs are the node, the query window, and nothing else. No locale, no user
preference, no ambient setting — those make the occurrence set a function of
*(file, viewer)* while every consumer downstream (notably the edit path, which
writes overrides keyed by expanded dates) treats it as a function of *(file)*.
An override written under one viewer's reading then lands on a date another
viewer's schedule never generates.

This was violated exactly once, by a `weekStart` parameter threaded from
`weekStartsOn(localePrefs)`, and it is worth knowing what it cost: a
`freq: weekly` + `interval >= 2` + `byweekday` rule expanded to **disjoint**
date sets for a Monday-first and a Sunday-first reader (data-integrity survey,
finding #6). The fix grounds the week on the series' own anchor date and
deletes the parameter, so the rule is now enforced by the signature rather than
by review. `weekStartsOn` still exists and is still locale-driven — it belongs
to *view layout* (month grid, date picker, weekday-checkbox order), which is a
different concern that happens to share a helper.

Note the ambiguity was never in *naming* a weekday: `byweekday` is stored as
words (`[mo, we, fr]`) and always was. It was in **bucketing** — which 7-day
window a date belongs to — which only becomes observable once `interval >= 2`
stops the windows tiling. Any future parameter should be checked against that
distinction before assuming an encoding change would help.

*Main-app entry point* (domain-aware):
- `expandRange(items, roots, from, to)` — takes a `StoreItem[]` and a `Roots`
  map and expands all series and standalones within the date window, returning
  `OccurrenceEntry<AppMetadata>[]` with file-level metadata joined from `roots`,
  `jsTime` and `ownerId` populated.
- `expandWithMultiday` — like `expandRange` but also generates virtual
  occurrences for days 2..N of multi-day events.
- `joinFileMeta`, `stableOccId` — metadata join and deterministic occurrence ID.

### `collapse.ts`
**Reverse-inheritance: `StoreItem[]` + `FileMetadata` → YAML object for saving.**

- `collapseToYaml(items, root?: FileMetadata)` — takes all `StoreItem`s for one
  `fileSlug` plus the optional per-file root metadata and produces the most
  compact `Record<string, unknown>` that round-trips back to the same store state.
  File-level fields (title, tags, topics) are emitted at the YAML root from `root`;
  occurrence fields (done, priority, duration, …) are emitted via the hoisting
  algorithm.

  The inheritance algorithm is driven by `computeSharedFields`:
  - **Simple cases** (single item, no override children): flat output — metadata
    alongside structural fields at root, no `defaults:` block.
  - **Single series with instances**: `defaults:` carries all series metadata;
    only structural fields (`date`, `time`, `repeat`) at root; each instance
    stores only its diff from the series.
  - **Multi-series / container**: `defaults:` carries metadata shared across
    *all* series and standalones; each series root holds only structural fields;
    series-specific metadata goes in the series' local `defaults:` block.

- `computeSharedFields(metas)` — pure, domain-agnostic helper.  Given N
  metadata objects, returns the fields every one of them carries with an equal
  value (unknown keys included, by structural equality).  Knows nothing about
  YAML structure, dates, or series.

  It replaced `hoistSharedMetadata`, which also returned a parallel
  `localDefaults` array of per-item diffs.  That half is gone: each item is now
  emitted with `occMetaToYaml(item.metadata, rootDefaults)`, which makes the
  same decision without materialising an intermediate array that had to be kept
  1:1 with the metadata list by index.

- `serializeChildren(children, seriesMeta)` — serialises override instances,
  diffing each against the series metadata.

---

## Unknown-key preservation

A file is regenerated from the store on every save, so anything the model has no
name for would be deleted on the first edit. To prevent that, each node's
**remainder** — its keys outside the reserved vocabulary — is carried verbatim in
an `extra` bag on `OccurrenceMetadata` / `FileMetadata` and re-emitted on collapse.

**Reserved vocabulary** (`src/model/fieldRegistry.ts`): `STRUCTURAL_KEYS` = `date`, `time`,
`repeat`, `excluded`, `instances`, `defaults` — plus every `INLINE_FIELDS` key at
both levels. `unknownKeys(fields)` returns everything else, or `undefined` when
there is nothing to carry (never `{}`, so files without unknown keys keep
byte-identical metadata).

**A structural key has no bag, so a wrong-shaped one is refused, not carried.**
The three homes for a value the model can't type cover five of the six key
classes and none of the structural ones: an unknown key rides in `extra`; a
registry key written in the wrong shape rides there too (`malformedKnownFields`)
and wins back on emission; a container's own keys ride down to its items
(`containerOwnRemainder`). A structural key can use none of them — `RESERVED_KEYS`
keeps it out of `extra` deliberately, because an `extra.date` re-emitted beside
the model's own would give the file two disagreeing schedules, which is exactly
what `emitExtra`'s `STRUCTURAL_KEYS` skip exists to prevent.

So `structuralShapeErrors` checks the shape of all six at every node of the RAW
tree, and `parseToStoreItems` throws when any of them is wrong: the file lands in
`unreadableFiles`, is named to the user, and — the point — is never written back,
so its bytes survive exactly as typed. Before this it parsed cleanly with the key
read as "absent" and the next save wrote the file without it, deleting a
schedule, an override list or a deliberate exclusion in silence; a scalar
`defaults:` was spread character by character and *added* ten garbage keys
(data-integrity survey, finding #4).

| Key | Must be | Read by |
|---|---|---|
| `date`, `time` | a scalar | `scalarToString` — a non-scalar reads back as absent |
| `excluded` | a boolean | `=== true` — every other value quietly means "not excluded" |
| `repeat` | a mapping | cast to `Repeat` unchecked; a scalar yields a series that generates nothing |
| `defaults` | a mapping | spread (`{ ...defaults, ...rawNode }`) — a scalar spreads per character |
| `instances` | a list of mappings | `Object.entries` per element — a scalar element explodes the same way |

An explicit YAML `null` is a value, not a wrong shape, for all six — the same
reading `parseInlineField` gives it for typed fields. The rule is checked on the
raw tree because two of the six *are* the tree (a malformed `defaults:` is gone
by the time an `EffectiveNode` exists), and that is sufficient: `mergeValue` only
ever returns one of the two values it was handed, so inheritance cannot mint a
shape the file did not contain. `__tests__/malformed-structural.test.ts` pins the
six repro files, the narrowness of the refusal, and that every key in
`STRUCTURAL_KEYS` has a shape rule at all.

For `time` on a series' override child, that `null` means "no time" (`noTime`
on the store item); omitting the key inherits the series' time.

Note what this deliberately is *not*: `roundTripLoss` is not the safety net here
and cannot be. It reports after the load, and a report the user has to act on
before their next save is a race they lose. Refusal is the only outcome that
keeps the bytes.

**Ownership rule — the root is an item, or the file owns it, never both.** The
remainder is computed **per node**, not per file; a per-file remainder spread back
over the collapse output re-emits `date`/`repeat`/`instances` twice (once fresh
from the model, once stale from the raw node) and gives the file a duplicate,
wrong schedule. The only node with two candidate homes is the file root, which
maps to `FileMetadata` *and*, in three of the four collapse shapes, to a
`StoreItem`. `nodeIsItem()` in `storeItems.ts` decides:

- **root is an item** → `FileMetadata.extra` stays empty; the root's keys (its own
  and its `defaults:` block's) ride on that item's metadata via
  `base = { ...childDefaults, ...fields }`.
- **container root** → `FileMetadata.extra` = the root's **own** keys only, read
  from `rawNode` without the legacy `defaults:` fallback that `buildRoot` uses for
  `title`/`tags`/`items`. Keys inside the root `defaults:` reach the items by
  inheritance and hoist back into `defaults:` on collapse.
- **every other node** → remainder of `{ ...childDefaults, ...fields }`.

**Exactly-once emission**, by collapse shape:

| Shape | file extra | occurrence extra |
|---|---|---|
| flat single series | ∅ | root, via `occMetaToYaml` |
| flat single standalone | ∅ | root |
| single series + `instances:` | ∅ | `defaults:`; children diffed away |
| container | root, via `fileMetaToYaml` | shared → root `defaults:`; divergent → local `defaults:` / instance |

Extras hoist and diff on the same rules as typed fields, but with `deepEqual`
(`inlineFieldEqual` is `===` for non-array kinds and cannot compare nested YAML
values). Hoisting is an optimisation — a key that fails to hoist stays on each
item and still round-trips. `emitExtra` skips `STRUCTURAL_KEYS` defensively so a
hand-built `StoreItem` can never overwrite the schedule it is emitting.

A registry key present in `extra` (a known field written in a shape the model
can't represent, e.g. `duration: [1, 2]`) **wins over the typed field** on
emission, because the typed field holds only the `''`/`[]` fallback. The edit path
must therefore strip a registry key out of `extra` whenever it writes that field —
see `storeOps.ts`. The same applies if `INLINE_FIELDS` ever grows: a new entry
must be stripped from existing `extra` bags on load, or a stale raw value shadows
the new typed field forever.

**Authored spelling is preserved, not just the value.** A value is only as good
as the characters that spell it: `1234567890123456789` re-derived from a
JavaScript number comes back `1234567890123456800`, `+49123456789` loses its
sign, `01234` its leading zero, and `"yes"` its quotes — which YAML 1.1 readers
(PyYAML, Ruby, js-yaml's default schema, Obsidian) then read as boolean `true`.
So `fileIO.ts` parses those leaves into a `RawScalar` carrying the source text
and the quoting style beside the parsed value, and `rawScalarTag` writes them
back out as themselves (data-integrity survey, finding #6).

`fieldRegistry.ts`'s `yamlKeyRole` draws the line, and the line is **Meridian
normalises what it writes and preserves what it doesn't**:

- **`date`, `time`, `repeat`, `excluded`** stay normalised. These are the
  schedule — the model computes them, and an edit moves them — which is also
  what `roundTripCheck.ts`'s `NORMALISED_KEYS` already promises about them.
- **Registry fields** keep their authored spelling for as long as nobody edits
  them. The source rides in `sources` (beside `extra`, not inside it) and
  `collapse.ts`'s `authoredOrTyped` consults it only while it still agrees with
  the typed value — so an edited field discards its own spelling with no
  bookkeeping, and `sources` can never disagree with the data it describes.
- **`meanwhile`** is typed but read as `opaque`: what a group's typed fields
  can't give back rides in that group's own `extra`, which wins on emission.
- **Unknown keys** are preserved throughout their subtree, since nothing in
  them may legitimately be reformatted.

A scalar is boxed **only when the plain value would lose something**
(`survivesPlainEmission`). `owner: alice` stays a plain string all the way
through, so a `RawScalar` in a bag always *means* "this cannot be rebuilt from
what it parsed to". `__tests__/scalar-fidelity.test.ts` sweeps that predicate
against the real serialiser rather than trusting it.

**Deliberate non-goals.** These are normalised away and are *not* bugs:
comments, key order, multiple consecutive blank lines (collapsed to the single
one `wrapFrontmatter`'s own separator inserts); a key's position when collapse
relocates it between the root and `defaults:`; anchors and aliases (expanded to
copies — `serializeRawNode` passes `aliasDuplicateObjects: false` so the writer
never mints one of its own either). Quoting style inside a *typed sequence*
(`tags:`, `items:`, `participants:`) is normalised too: `yamlKeyRole`'s `leaf`
role covers scalars, and a sequence is not one.

**Known open loss — not a non-goal.** Absent-vs-empty for required arrays is
still lost, and it is a real defect, not something normalised away on purpose.
It used to be the last clause of the paragraph above, which meant a live loss
was sitting inside a list introduced as "*not* bugs" — the one place in this
file a data-integrity run is most likely to read past it. It has its own
heading now so that can't happen again. Anything genuinely deliberate belongs
above; anything still open belongs here.

(Four items used to be in this list and no longer are:
- **Quoting style**, in the cases above — see the section just above this one.
- **Metadata on an excluded instance** — `serializeChildren` now diffs an
  excluded child against the series metadata like any other override, so
  exclusion only suppresses the occurrence, it no longer erases what was
  written on it.
- **Fields on nested container nodes** — a container's own remainder (no
  `StoreItem` of its own to hang it on) is now carried down to its descendant
  items instead of discarded; `computeSharedFields` collapses it back to a
  shared `defaults:` block when every descendant agrees. See `storeItems.ts`'s
  `containerOwnRemainder`.
- **Markdown-body leading/trailing whitespace, and the file's line-ending
  convention** — `fileIO.ts` used to `.trim()` the whole body (stripping
  meaningful indentation on its first line along with the incidental blank
  line Meridian's own separator inserts) and hardcode LF regardless of the
  source, guaranteeing mixed `\r\n`/`\n` output for any CRLF-authored file.
  `loadFile` now strips only the incidental leading blank line and the file's
  own trailing newline, tracks the source's line-ending/trailing-newline
  convention as `FileMetadata.fileConvention`, and `wrapFrontmatter` re-applies
  it to the structural glue it generates — never to the body's own bytes,
  which were never touched to begin with. `fileConvention` is carried forward
  across edits by `editedEntry` in `storeOps.ts`, the same way `extra` is;
  omitting that carry-forward is the trap that would silently revert a file to
  LF on its next edit.

See `__tests__/round-trip-totality.test.ts` and `__tests__/edits.test.ts`'s
`excludeOccurrence` cases for the first; the same file's container-remainder
and line-ending cases for the other two.)

**On the edit side, an edit never mints unknown keys** — they originate only at
parse time and flow through. Every bag reaching `storeOps.ts` is therefore
derived from some parsed base, which is what lets `mergeOccMeta` use a single
rule: typed fields take the patch (the newer, editor-supplied value), unknown
keys take the base (so a series' `owner: alice` cannot overwrite an override's
own `owner: bob` when a scope-`single` edit rebuilds that override from its
series). `storeOps.ts` keeps metadata construction to four functions for this
reason; see the "Metadata constructors" section there before adding a fifth.

The invariant is enforced by two test files:

- `__tests__/unknown-keys.test.ts` — `collectKeyValues` asserts **set
  containment** of every source key/value pair in the saved output, since
  collapse legitimately relocates keys and changes how often they appear.
- `__tests__/extras-preservation.test.ts` — asserts that any item or root
  **surviving an operation under the same id** keeps the unknown keys it had,
  across every exported `storeOps` operation, and fails when a newly exported
  one is neither exercised nor exempted. Its cases deliberately target an
  instance whose key *diverges* from its series: an operation that merges the
  two bags the wrong way round still looks correct on an instance that agrees
  with its series, so an agreeing target would let a clobbering merge pass.

Note that `yaml-roundtrip.test.ts` cannot catch a loss here: it asserts a fixed
point on Meridian's *own* output, and the loss happens on the first pass.

---

### `storeOps.ts`
**Pure edit operations on `StoreData = { items: StoreItem[], roots: Roots }`.**

No store, React, or file I/O dependencies.

- `applyEdit(data, occ, scope, fields, draftId?): StoreData` — apply an editor save
  across four scopes: `'all'`, `'single'`, `'future'` (series split), `'add'`. Updates
  both items (occurrence-level changes) and roots (file-level title/tags/items).
  With `occ == null` it creates a brand-new entry; `draftId` is the editor draft's
  identity, stamped on the created item so a repeat commit for the same draft
  upserts instead of creating a second file.
- `newEntryKey(data, vaultId, title, draftId?): EntryKey` — the key a new entry
  will occupy. Never returns a key another file already owns: colliding titles
  (`titleToSlug` collapses punctuation, accents, and everything past 60 chars)
  get a `-2`, `-3`, … suffix rather than overwriting the file already there.
  Callers persist the key this returns, not `titleToSlug(title)`.
- `editedEntry(prev, key, fields, items): Entry` — the entry after an edit:
  file-level fields from `fields`, occurrences from `items`. The occurrences are
  a required argument, so the root cannot be updated without saying what the
  entry now contains — the slip that used to leave a root matching no item.
  Replaces `updateRoot`, which took and returned the roots map alone.
- `toggleDone`, `excludeOccurrence`, `deleteByEntryKey`, `deleteFollowing`
  — take and return `StoreData` (`{ entries }`), editing one `Entry` in place.
  Removing an entry's last occurrence removes the entry: `Entry['items']` is
  non-empty, so there is no root-with-no-occurrences state to leave behind.
- `upsertOverride`, `findSeries`, `entryKeyItems`

### `__tests__/`
Test suite (Vitest).  See `__tests__/fixtures/` for canonical `.md` files used
as round-trip and edit-operation golden inputs.

---

## Layering rules

| Concern | Where it lives |
|---|---|
| Domain field names used in logic | `storeOps.ts`, `storeItems.ts`, `collapse.ts` via `INLINE_FIELDS` registry |
| Field-agnostic tree / inheritance | `inheritance.ts`, `nodeSchema.ts` |
| Structural-field expansion (generic pass-through metadata) | `expandNode`, `mergeNode` (internal) in `expansion.ts` |
| Persistence / Dexie cache | `src/storage/cache/` |
| React state / store mutations | `src/routes/`, `src/store.ts` |
| UI formatting, dialogs, editor state | `src/editor/`, `src/components/`, `src/format.ts` |

The `inheritance.ts` / `nodeSchema.ts` files remain fully field-agnostic.
`expansion.ts`'s internal engine (`expandNode`, `mergeNode`) knows only the
structural fields that affect scheduling (`date`, `time`, `repeat`, `excluded`,
`done`); all other domain fields flow through as opaque `M`. `expandRange` is
the domain-aware entry point that bridges `StoreItem[]` into the engine and
assembles typed `OccurrenceEntry<AppMetadata>[]` on the way out.
`collapse.ts` uses the `INLINE_FIELDS` registry rather than hard-coding field names.
