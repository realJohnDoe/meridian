/**
 * Parse a file (path + raw content) into StoreItem[] + FileMetadata root.
 *
 * This is the single load path for both disk files and seed YAML strings.
 * RawNode / EffectiveNode are implementation details of this pipeline — callers
 * receive an `Entry` ({ key, root, items }) and never need the YAML shape. The one exception is NodeInheritanceDebugger, which imports
 * EffectiveNode from inheritance.ts directly to visualise the parse tree.
 *
 * StoreItem carries OccurrenceMetadata only (no file-level fields).
 * File-level fields (title/tags/topics/body) live in the returned FileMetadata
 * and belong in the store's roots map keyed by EntryKey.
 */

import { loadFile, pathToSlug, pathToKey } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import { buildEffectiveTree } from './inheritance'
import type { EffectiveNode } from './inheritance'
import { hasRepeat } from './expansion'
import type { Repeat } from '@/types'
import type { StoreItem, FileMetadata, FileFields, OccurrenceMetadata, Entry } from '@/types'
import { extractFileMetadata, extractOccurrenceMetadata, scalarToString, structuralShapeErrors, unknownKeys, yamlKeyRole, FILE_LEVEL_SPECS, STRUCTURAL_KEYS } from './fieldRegistry'

// ── Walker ────────────────────────────────────────────────────────────────────

/**
 * True when this node materialises as a StoreItem of its own (series or
 * standalone occurrence) rather than acting as a pure container for `instances`.
 *
 * Also decides who owns the file root's unknown frontmatter keys: when the root
 * IS an item, its keys ride on that item's metadata; only a container root hands
 * them to FileMetadata. Either way exactly one of the two emits them — see
 * `buildRoot` and src/model/AGENTS.md.
 */
function nodeIsItem(n: EffectiveNode): boolean {
  return hasRepeat(n) || n.fields.date !== undefined || n.instances.length === 0
}

/**
 * Occurrence metadata for a node that is not the file root.
 *
 * `mergedFields` (parent-inherited + this node's own, typically `base` or
 * `{...base, ...child.fields}`) drives the normal typed-field extraction, same
 * as always. `ownFields` — this node's own explicit properties only, *not*
 * merged with anything inherited — drives a second, narrower check: does this
 * node itself explicitly write a file-level key (title/tags/items)?
 *
 * That second check has to read `ownFields`, not `mergedFields`. A node whose
 * `title` came from an inherited `defaults:` block (`mergedFields.title` set,
 * `ownFields.title` absent) is not this bug — the file root's own `defaults:`
 * block is already read directly by `buildRoot`'s legacy-nesting fallback, so
 * rescuing that same inherited value here a second time, onto every override
 * that merely inherited it, would emit `title:` on each one for no reason.
 * Only a node's own DIVERGENT title — one it wrote itself, not one it
 * inherited — has nowhere else to go and needs rescuing (data-integrity
 * survey, finding #5a).
 */
function extractItemMetadata(
  mergedFields: Record<string, unknown>,
  ownFields: Record<string, unknown>,
  isRoot: boolean,
): OccurrenceMetadata {
  const meta = extractOccurrenceMetadata(mergedFields)
  if (isRoot) return meta
  const fileLevelRemainder: Record<string, unknown> = {}
  for (const spec of FILE_LEVEL_SPECS) {
    if (spec.key in ownFields) fileLevelRemainder[spec.key as string] = ownFields[spec.key as string]
  }
  if (Object.keys(fileLevelRemainder).length === 0) return meta
  // fileLevelRemainder keys are, by construction, never already in meta.extra
  // (RESERVED_KEYS filtered them out of it) — spread order only matters for
  // documenting the same "more specific wins" convention `withAncestorRemainder`
  // relies on below.
  return { ...meta, extra: { ...fileLevelRemainder, ...meta.extra } }
}

/**
 * A container node's own remainder — everything on it besides structural keys.
 *
 * A container (no `date`, no `repeat`) never becomes a `StoreItem` of its own,
 * so unlike a series or standalone it has no `extra` bag to carry its own keys
 * in. Without this, any key written directly on a container — `project: apollo`
 * on a nested grouping entry, say — is silently deleted on the first save (data-
 * integrity survey, finding #5b), same failure as #5a but for a node that can
 * never be rescued by `extractItemMetadata` because it never reaches it.
 *
 * Deliberately untyped: unlike `extractItemMetadata`, this never routes a key
 * through `parseInlineField`/`OCCURRENCE_FIELDS` even if it happens to share a
 * name with a registry field (e.g. a bare `done: false` written directly on a
 * container). Only `defaults:` is specified to propagate as a typed value
 * (spec §2); a container's own bare fields are outside that spec entirely, so
 * treating one as a typed default would invent behaviour nothing asked for.
 * This carries the bytes, nothing more — same restraint as the excluded-child
 * fix (`serializeChildren`) and the malformed-known-field fallback.
 */
function containerOwnRemainder(ownFields: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(ownFields)) {
    if (!STRUCTURAL_KEYS.has(k)) out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Merge remainder carried down from an enclosing container (see
 * `containerOwnRemainder`) onto an item's own metadata. `meta.extra` spread
 * last so the item's own value for a key always wins over an ancestor's —
 * same child-overrides-parent precedence `defaults:` inheritance already uses
 * everywhere else.
 */
function withAncestorRemainder(meta: OccurrenceMetadata, ancestorRemainder: Record<string, unknown>): OccurrenceMetadata {
  if (Object.keys(ancestorRemainder).length === 0) return meta
  return { ...meta, extra: { ...ancestorRemainder, ...meta.extra } }
}

/**
 * Walk an inheritance-resolved EffectiveNode tree and emit StoreItems.
 *
 *  - Series node (has `repeat`) → RepeatPattern. Its metadata merges the node's
 *    accumulated `childDefaults` (where task fields like `done`/`priority` live
 *    when written in a `defaults:` block) under its own `fields`.
 *  - Explicit instance children of a series → OccurrenceEntry overrides (with
 *    `ownerId`); exclusion markers kept as `excluded: true`.
 *  - Nested series child → walked as its own flat sibling series.
 *  - Node with a `date` but no `repeat` → standalone OccurrenceEntry; its
 *    explicit instances become additional standalones.
 *  - Container node (no repeat, no date) → recurse into instances, carrying its
 *    own remainder down (`containerOwnRemainder`) — except at the root, whose
 *    own remainder is already `FileMetadata.extra`'s job (`buildRoot`); carrying
 *    it here too would emit it twice.
 */
function effectiveNodeToStoreItems(
  tree: EffectiveNode,
  entryKey: EntryKey,
): StoreItem[] {
  const result: StoreItem[] = []

  // Collision guard: tracks how many times each derived key has been emitted
  // within this file so duplicate-date items get unique #2/#3 suffixes.
  const usedKeys = new Map<string, number>()
  function stableId(key: string): string {
    const n = (usedKeys.get(key) ?? 0) + 1
    usedKeys.set(key, n)
    return n === 1 ? key : `${key}#${n}`
  }

  function walk(n: EffectiveNode, isRoot: boolean, ancestorRemainder: Record<string, unknown>) {
    // Merge childDefaults under fields so task defaults (done/priority) that live
    // in a `defaults:` block survive — mirrors `toExpandable` in expansion.ts.
    const base = { ...n.childDefaults, ...n.fields }

    if (hasRepeat(n)) {
      const anchorDate = scalarToString(n.fields.date) ?? ''
      const anchorTime = scalarToString(n.fields.time) ?? ''
      const seriesId = stableId(`${entryKey}|series|${anchorDate}|${anchorTime}`)
      result.push({
        date:   anchorDate,
        time:   scalarToString(n.fields.time) ?? null,
        repeat: n.fields.repeat as Repeat,
        entryKey,
        id:     seriesId,
        metadata: withAncestorRemainder(extractItemMetadata(base, n.ownFields, isRoot), ancestorRemainder),
      })
      for (const child of n.instances) {
        if (hasRepeat(child)) { walk(child, false, ancestorRemainder); continue }  // nested series → flat sibling
        const childDate = scalarToString(child.fields.date) ?? ''
        const childTime = scalarToString(child.fields.time) ?? ''
        result.push({
          date:    childDate,
          time:    scalarToString(child.fields.time) ?? null,
          source:  'explicit',
          entryKey,
          id:      stableId(`${seriesId}|inst|${childDate}|${childTime}`),
          ownerId: seriesId,
          ...(child.fields.excluded === true ? { excluded: true as const } : {}),
          ...(child.fields.time === null ? { noTime: true } : {}),
          metadata: withAncestorRemainder(extractItemMetadata({ ...base, ...child.fields }, child.ownFields, false), ancestorRemainder),
        })
      }
    } else if (nodeIsItem(n)) {
      // A node with a date, OR a leaf with none (e.g. an undated task/note),
      // becomes a standalone occurrence. The empty-date case keeps undated items
      // representable so they round-trip and stay searchable.
      const occDate = scalarToString(n.fields.date) ?? 'undated'
      const occTime = scalarToString(n.fields.time) ?? ''
      result.push({
        date:   scalarToString(n.fields.date) ?? '',
        time:   scalarToString(n.fields.time) ?? null,
        source: 'explicit',
        entryKey,
        id:     stableId(`${entryKey}|occ|${occDate}|${occTime}`),
        metadata: withAncestorRemainder(extractItemMetadata(base, n.ownFields, isRoot), ancestorRemainder),
      })
      for (const child of n.instances) {
        if (child.fields.excluded === true) continue
        const childDate = scalarToString(child.fields.date) ?? 'undated'
        const childTime = scalarToString(child.fields.time) ?? ''
        result.push({
          date:   scalarToString(child.fields.date) ?? '',
          time:   scalarToString(child.fields.time) ?? null,
          source: 'explicit',
          entryKey,
          id:     stableId(`${entryKey}|occ|${childDate}|${childTime}`),
          metadata: withAncestorRemainder(extractItemMetadata({ ...base, ...child.fields }, child.ownFields, false), ancestorRemainder),
        })
      }
    } else {
      // Container node. Root's own remainder is buildRoot's job (FileMetadata.extra) —
      // carrying it here too would emit it a second time on every descendant item.
      const ownRemainder = isRoot ? undefined : containerOwnRemainder(n.ownFields)
      const nextAncestorRemainder = ownRemainder ? { ...ancestorRemainder, ...ownRemainder } : ancestorRemainder
      n.instances.forEach(child => walk(child, false, nextAncestorRemainder))
    }
  }

  walk(tree, true, {})
  return result
}

/**
 * The parse-failure message for a list of problems. Capped: one pathological
 * file must not produce a toast the user cannot dismiss past, and the first few
 * are enough to find the file and open it.
 */
function summarise(problems: string[]): string {
  const shown = problems.slice(0, 3).join('; ')
  return problems.length > 3 ? `${shown} (+${problems.length - 3} more)` : shown
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * What the parse boundary yields for one file: an `Entry`.
 *
 * This is the shape the store keeps, and the shape `serializeEntry` takes at
 * the far end of the pipeline — the parse and write ends have always agreed on
 * it; only the middle used to shred it into two flat collections.
 */
export type ParseResult = Entry

/**
 * Parse a markdown/YAML file into the `Entry` it describes.
 * Replaces `rawToNode` + `nodesToStoreItems`.
 *
 * Always yields at least one item for any file it can read: a node becomes an
 * item when it repeats, carries a date, or has no `instances` of its own, and
 * that last clause makes even an empty file, a bare `title:`, `instances: []`
 * and a body-only file yield one. The one input that yields nothing does so by
 * *throwing* — `---\n---\n`, an empty frontmatter block, which YAML reads as
 * two documents — and that routes to `unreadableFiles`, which holds neither a
 * root nor items. Keep that throw path as it is: `Entry`'s non-empty `items`
 * depends on it.
 *
 * Throws for one other reason, deliberately: a structural key written in a
 * shape the model cannot read (`structuralShapeErrors`). See the throw site
 * below for why refusing is the *safe* outcome rather than the harsh one.
 */
export function parseToStoreItems(path: string, content: string, vaultId: string): ParseResult {
  // `yamlKeyRole` is what makes a save preserve the characters the user wrote
  // for everything Meridian does not itself compute — see its doc comment for
  // where that line falls. Every other `loadFile` caller keeps the plain
  // default, so this is the one path that carries authored sources.
  const { rawNode, body, convention } = loadFile(path, content, yamlKeyRole)
  // A malformed structural key is refused, not repaired. Every other key in a
  // file has somewhere to sit when the model can't type it — an unknown key
  // rides in `extra`, a registry key written wrong rides there too
  // (`malformedKnownFields`) and wins back on emission. These six have neither
  // home by construction, so before this they were read as "absent" and the
  // next save wrote the file back without them: a schedule, an override list,
  // or a deliberate exclusion deleted with no warning, and in the `defaults:`
  // case ten garbage keys added (data-integrity survey, finding #4).
  //
  // Refusing is what keeps the user's bytes: an unreadable file is named in a
  // toast and in the sync panel, and — the part that matters — Meridian never
  // writes to a file it did not load, so the original stays on disk exactly as
  // typed, fixable in any text editor. The alternative, carrying the value in a
  // structural remainder, means guessing a schedule from a value the model
  // could not read and re-emitting it beside the one it computed; a wrong guess
  // there is a silent rewrite of the user's file, which is the failure this
  // finding is about.
  const malformed = structuralShapeErrors(rawNode)
  if (malformed.length > 0) throw new Error(`malformed frontmatter — ${summarise(malformed)}`)
  const entryKey = pathToKey(vaultId, path)
  const tree = buildEffectiveTree(rawNode)
  const [first, ...rest] = effectiveNodeToStoreItems(tree, entryKey)
  // The narrowing that makes `Entry['items']` non-empty, and it is total rather
  // than a fallback: a node becomes an item when it repeats, carries a date, or
  // has no `instances` of its own, and that last clause catches every otherwise
  // empty shape — an empty file, a bare `title:`, `instances: []`, `instances:`
  // null, all-excluded children, nested empty containers, a body-only file.
  //
  // Nothing readable reaches this throw. What does reach it would be a file
  // Meridian cannot represent, and it lands where every such file already
  // lands: the caller's catch, which records it in `unreadableFiles` — holding
  // neither a root nor items, and so consistent with the invariant rather than
  // a hole in it. Synthesizing a placeholder item instead would put the entry
  // back in the store as something the user never wrote.
  if (!first) throw new Error(`${path}: frontmatter describes no occurrence`)
  // vaultId/fileSlug/fileConvention are the caller's to supply — `buildRoot`
  // returns `FileFields`, so leaving any of them out is a compile error rather
  // than a root that silently forgot which vault it came from.
  const root: FileMetadata = {
    ...buildRoot(rawNode, body, nodeIsItem(tree)),
    vaultId,
    fileSlug: pathToSlug(path),
    fileConvention: convention,
  }
  return { key: entryKey, root, items: [first, ...rest] }
}

/**
 * Build the FileMetadata for a file from its raw frontmatter + body.
 *
 * File-level fields (title/tags/items) belong to the whole file. They are
 * written at the top-level frontmatter root and are NOT propagated to child
 * series by the defaults-only inheritance engine — so instead of copying them
 * onto every item, we model them explicitly as a FileMetadata entry in the
 * roots map. The markdown body (also file-level) lives there too.
 *
 * File-level values are read from the root frontmatter, falling back to a
 * top-level `defaults:` block for legacy files where they were nested.
 *
 * The unknown-key remainder does NOT use that fallback: it is read from the
 * root's own keys only, and only when the root is a container. Keys inside the
 * root `defaults:` block are inherited by the items, which carry them and hoist
 * them back into `defaults:` on collapse — reading them here too would emit them
 * a second time at the root.
 */
function buildRoot(
  rawNode: Record<string, unknown>,
  body: string,
  rootIsItem: boolean,
): FileFields {
  const defaults = (rawNode.defaults as Record<string, unknown> | undefined) ?? {}
  return extractFileMetadata(
    { ...defaults, ...rawNode, body: body || undefined },
    rootIsItem ? undefined : unknownKeys(rawNode),
  )
}
