// ── INLINE-FIELD REGISTRY ────────────────────────────────────────────────────
// The YAML parse/coercion runtime for persisted (frontmatter) metadata: the
// single source of truth for which fields exist, what shape each holds, and how
// a raw YAML value becomes a typed one. Lives in model/ because model/ is the
// only consumer — storeItems, collapse, expansion, inheritance, dateUtils,
// duration and roundTripCheck. Deliberately NOT exported from model/index.ts:
// this is the domain core's internals, not its public surface.

import { isValid, parseISO } from 'date-fns'
import type { FileMetadata, FileFields, MeanwhileGroup, OccurrenceMetadata, Priority } from '@/types'
import { isRawScalar, rawScalarValue } from '@/fileIO'
import type { KeyRole, KeyRoles, RawScalar } from '@/fileIO'

const PRIORITIES: readonly Priority[] = ['high', 'medium', 'low']

// `level` distinguishes file-level fields (on the root, shared by all
// occurrences) from occurrence-level fields (per series/occurrence).

export type InlineFieldKind = 'string' | 'boolean' | 'priority' | 'retention' | 'day' | 'stringArray' | 'groups'

interface InlineFieldSpec {
  key:    keyof (FileMetadata & OccurrenceMetadata)
  kind:   InlineFieldKind
  level:  'file' | 'occurrence'
  /** Required fields get a non-undefined default ('' or []) when absent from raw. */
  required?: boolean
}

const INLINE_FIELDS: readonly InlineFieldSpec[] = [
  { key: 'title',        kind: 'string',      level: 'file',       required: true },
  { key: 'tags',         kind: 'stringArray', level: 'file',       required: true },
  { key: 'items',        kind: 'stringArray', level: 'file',       required: true },
  // Not `required`: unlike title/tags/items, an absent key and an explicit
  // `false` must read back identically as "not archived" AND still round-trip
  // a hand-written `false` — see FileMetadata.archived's doc comment.
  { key: 'archived',     kind: 'boolean',     level: 'file' },
  { key: 'archivedAt',   kind: 'day',         level: 'file' },
  { key: 'retention',    kind: 'retention',   level: 'file' },
  { key: 'done',         kind: 'boolean',     level: 'occurrence' },
  { key: 'participants', kind: 'stringArray', level: 'occurrence', required: true },
  { key: 'meanwhile',    kind: 'groups',      level: 'occurrence' },
  { key: 'priority',     kind: 'priority',    level: 'occurrence' },
  { key: 'duration',     kind: 'string',      level: 'occurrence' },
  { key: 'timezone',     kind: 'string',      level: 'occurrence' },
]

/** Occurrence-level inline field specs only (used by collapse/storeOps). */
export const OCCURRENCE_FIELDS = INLINE_FIELDS.filter(s => s.level === 'occurrence')

/** File-level inline field specs (derived from level; replaces FILE_LEVEL_FIELDS). */
export const FILE_LEVEL_SPECS = INLINE_FIELDS.filter(s => s.level === 'file')

/** Registry keys read as text, where `60` and `"60"` mean the same. */
export const TEXT_KEYS: ReadonlySet<string> = new Set(
  INLINE_FIELDS.filter(s => s.kind === 'string' || s.kind === 'stringArray').map(s => s.key),
)

// ── Unknown-key preservation ──────────────────────────────────────────────────
// Everything outside this vocabulary is carried verbatim in an `extra` bag so a
// save never deletes frontmatter the model has no name for. See
// src/model/AGENTS.md for the ownership rule and the exactly-once guarantee.

/** Keys the YAML shape itself owns — never metadata, never part of `extra`. */
export const STRUCTURAL_KEYS: ReadonlySet<string> = new Set([
  'date', 'time', 'repeat', 'excluded', 'instances', 'defaults',
])

/** Structural keys plus every registry key, at both levels. */
const RESERVED_KEYS: ReadonlySet<string> = new Set([
  ...STRUCTURAL_KEYS,
  ...INLINE_FIELDS.map(s => s.key as string),
])

// ── Structural-key shapes ─────────────────────────────────────────────────────
//
// The `extra` bag catches a key the model has no name for, and
// `malformedKnownFields` below catches a registry key written in a shape the
// registry can't type — but a STRUCTURAL key has neither home. `RESERVED_KEYS`
// keeps it out of `extra` (an `extra.date` re-emitted beside the model's own
// would give the file two disagreeing schedules, which is what `emitExtra`'s
// skip exists to prevent), and `malformedKnownFields` only ever looks at
// `INLINE_FIELDS`. So a `date:` holding a list, an `excluded:` holding a
// string, a `defaults:` holding a scalar had nowhere to go and was deleted on
// the next save — silently, since these are the very keys the model re-derives
// (data-integrity survey, finding #4).
//
// The answer is neither bag: a file whose schedule Meridian cannot read is
// refused outright, at `parseToStoreItems`, so it lands in `unreadableFiles`
// where it is named to the user and — the point — never written back. A wrong
// guess about what the user meant is a rewrite of their file; a refusal is not.

/** What one structural key's value has to be for the model to read it. */
type StructuralShape = 'scalar' | 'flag' | 'mapping' | 'nodeList'

/**
 * The shape of every `STRUCTURAL_KEYS` member — the whole set, which
 * `__tests__/malformed-structural.test.ts` pins so a seventh structural key
 * cannot be added without saying what shape it holds.
 *
 *  - `date`/`time` are read through `scalarToString`, so anything that is not
 *    a scalar reads back as "absent".
 *  - `excluded` is read as `=== true`, which quietly calls every other value
 *    "not excluded" — the case that resurrects an occurrence the user hid.
 *  - `repeat` is passed to the expansion engine as a `Repeat` without a cast
 *    check; a scalar there, or a block without a known `type`, yields a series
 *    that generates nothing.
 *  - `defaults` is spread (`{ ...defaults, ...rawNode }`), so a scalar spreads
 *    character by character and *adds* `"0": e`, `"1": v`, … to the file.
 *  - `instances` is `Array.isArray(…) ? … : []`, and each element is walked
 *    with `Object.entries`, which explodes a non-mapping element the same way.
 */
const STRUCTURAL_SHAPES: ReadonlyMap<string, StructuralShape> = new Map([
  ['date',      'scalar'],
  ['time',      'scalar'],
  ['repeat',    'mapping'],
  ['excluded',  'flag'],
  ['instances', 'nodeList'],
  ['defaults',  'mapping'],
])

/** How each shape reads in a message addressed to someone editing YAML. */
const SHAPE_WANTED: Record<StructuralShape, string> = {
  scalar:   'a single value',
  flag:     'true or false',
  mapping:  'a block of keys',
  nodeList: 'a list of entries',
}

function isMapping(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !isRawScalar(v)
}

function shapeHolds(shape: StructuralShape, v: unknown): boolean {
  // An absent key and an explicit YAML `null` are the same "nothing here" for
  // every structural key — `null` is how a node says it overrides an inherited
  // value with nothing, exactly as `parseInlineField` reads it for typed
  // fields — so neither is a malformed shape.
  if (v === null || v === undefined) return true
  const value = rawScalarValue(v)
  switch (shape) {
    case 'scalar':   return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    case 'flag':     return typeof value === 'boolean'
    case 'mapping':  return isMapping(v)
    case 'nodeList': return Array.isArray(v) && v.every(isMapping)
  }
}

/** The value's shape, in the same vocabulary `SHAPE_WANTED` uses. */
function describeShape(v: unknown): string {
  if (Array.isArray(v)) return v.every(isMapping) ? 'a list of entries' : 'a list'
  if (isMapping(v)) return 'a block of keys'
  const value = rawScalarValue(v)
  return typeof value === 'boolean' ? String(value)
    : typeof value === 'number' ? 'a number'
    : 'text'
}

const childPath = (at: string, segment: string): string => (at ? `${at}.${segment}` : segment)

/**
 * Every structural key in this raw node's tree whose value the model cannot
 * read, described for the person who wrote the file. Empty for any file
 * Meridian can load — which is every file it has ever written.
 *
 * Walks the RAW tree (before `buildEffectiveTree`), because two of the six keys
 * are the tree: a malformed `defaults:`/`instances:` is gone by the time an
 * `EffectiveNode` exists. Inheritance cannot introduce a shape that was not
 * already in the file — `mergeValue` only ever returns one of the two values it
 * was given — so checking the raw tree checks the effective one too.
 *
 * Recursion mirrors `yamlKeyRole`'s `node`/`nodeList` roles: a well-shaped
 * `defaults:` block and each well-shaped `instances:` element are nodes in
 * their own right and carry structural keys of their own. A key already
 * reported is not recursed into — there is nothing trustworthy underneath it.
 */
export function structuralShapeErrors(node: Record<string, unknown>, at = ''): string[] {
  const out: string[] = []
  const where = at ? ` (at ${at})` : ''
  for (const [key, value] of Object.entries(node)) {
    const shape = STRUCTURAL_SHAPES.get(key)
    if (shape === undefined) continue
    if (!shapeHolds(shape, value)) {
      out.push(`'${key}' must be ${SHAPE_WANTED[shape]}, not ${describeShape(value)}${where}`)
      continue
    }
    if (key === 'date') {
      const text = scalarToString(rawScalarValue(value))
      if (text && !parseDateString(text)) {
        out.push(`'date' must be a date like 2026-12-31, not '${text}'${where}`)
        continue
      }
    }
    if (key === 'repeat' && isMapping(value)) {
      const type = rawScalarValue(value.type)
      if (type !== 'schedule' && type !== 'after_completion') {
        out.push(`'repeat' needs 'type: schedule' or 'type: after_completion'${where}`)
      }
    }
    if (key === 'defaults' && isMapping(value)) {
      out.push(...structuralShapeErrors(value, childPath(at, 'defaults')))
    } else if (key === 'instances' && Array.isArray(value)) {
      value.forEach((child, i) => {
        if (isMapping(child)) out.push(...structuralShapeErrors(child, childPath(at, `instances[${i}]`)))
      })
    }
  }
  return out
}

/**
 * How much of each key's authored formatting a save preserves — the policy
 * behind `fileIO.ts`'s `KeyRoles` mechanism, stated here because this module
 * owns the vocabulary it is expressed in.
 *
 * Two consumers, deliberately: `parseToStoreItems` uses it to decide what to
 * KEEP, and `roundTripCheck.ts` uses it to decide what to CHECK (`opaque`
 * compares by source, `plain`/`leaf` by value, `node`/`nodeList` recurse).
 * Those have to be the same answer — a guard that thought a key was normalised
 * while the writer preserved it, or the reverse, would be silently wrong in
 * one direction or noisy in the other — so they read one table rather than
 * keeping two that agree by convention. Every other `loadFile` caller keeps
 * the all-`plain` default and is unaffected.
 *
 * The line it draws: **Meridian normalises what it writes, and preserves what
 * it doesn't.**
 *
 *  - `defaults`/`instances` are the node structure, so they are recursed into
 *    and their contents get roles of their own.
 *  - The remaining `STRUCTURAL_KEYS` (`date`, `time`, `repeat`, `excluded`) are
 *    the schedule. The model computes these — a date the user typed is one an
 *    edit may move — so they stay normalised, which is also exactly what
 *    `roundTripCheck.ts`'s `NORMALISED_KEYS` already promises about them.
 *  - Every registry key is a `leaf`: its typed value is the model's, but the
 *    *characters* are the user's for as long as the value is untouched, so a
 *    hand-written `title: "yes"` keeps its quotes. Only scalars qualify;
 *    `tags:`/`items:`/`participants:` are sequences and fall back to `plain`,
 *    so element formatting inside them is still normalised.
 *  - `meanwhile` is a registry key but `opaque`: a group may hold keys of its
 *    own, and those are preserved like any other unknown key.
 *  - Everything else is `opaque`: Meridian has no name for it, so no part of
 *    it may be reformatted.
 */
export const yamlKeyRole: KeyRoles = (key): KeyRole =>
  key === 'defaults'          ? 'node'
  : key === 'instances'       ? 'nodeList'
  : STRUCTURAL_KEYS.has(key)  ? 'plain'
  : key === 'meanwhile'       ? 'opaque'
  : RESERVED_KEYS.has(key)    ? 'leaf'
  : 'opaque'

/**
 * Split a node's raw fields into the values the registry logic reads and the
 * sources behind them.
 *
 * `opaque` keys are not unwrapped: an unknown key's `RawScalar` has to stay
 * where it is, because `extra` carries it through the pipeline verbatim and
 * `emitExtra` writes it straight back out. A registry key's does not — its
 * typed value is what the store holds, so the source is set aside in `sources`
 * for `collapse.ts` to reach for on emission (see `authoredOrTyped` there).
 *
 * Without this split, a wrapped `title` would reach `scalarToString`, come back
 * `undefined`, and be judged malformed — parking the wrapper in `extra` and
 * blanking the typed title.
 */
function splitSources(fields: Record<string, unknown>): {
  plain:    Record<string, unknown>
  sources?: Record<string, RawScalar>
} {
  let sources: Record<string, RawScalar> | undefined
  const plain: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(fields)) {
    if (isRawScalar(v) && yamlKeyRole(k) !== 'opaque') {
      plain[k] = v.value
      ;(sources ??= {})[k] = v
    } else {
      plain[k] = v
    }
  }
  return sources ? { plain, sources } : { plain }
}

/**
 * The subset of `sources` belonging to `specs` — one level's keys only, and
 * never a key that came back in `malformed`.
 *
 * `collapse.ts`'s `authoredOrTyped` — the only reader of a field's `sources`
 * entry — is itself skipped for any key present in `extra` (a malformed key
 * defers to `emitExtra` instead, see the "written in a shape the model can't
 * type" comment there), so a malformed key's box is write-side dead weight:
 * carried in memory, never consulted. Keeping it anyway made a generated
 * round trip through a malformed registry field's `sources` bag come back
 * unstable — present on the first parse, silently gone on the second the
 * moment collapse's own re-quoting decision (the string auto-quoted only when
 * necessary, same logic that already normalises e.g. an unnecessarily-quoted
 * `"hello"` title) happened not to need a box that generation. No file content ever
 * changed either way — `roundTripLoss` stayed empty throughout — but
 * `assertCollapseTotality` compares the metadata objects themselves, so the
 * asymmetry was a real (if inert) totality-check failure, caught by
 * `round-trip-generated.test.ts`.
 */
function sourcesFor(
  sources: Record<string, RawScalar> | undefined,
  specs: readonly InlineFieldSpec[],
  malformed: Record<string, unknown> | undefined,
): Record<string, RawScalar> | undefined {
  if (!sources) return undefined
  const out: Record<string, RawScalar> = {}
  for (const spec of specs) {
    if (malformed && spec.key in malformed) continue
    const raw = sources[spec.key as string]
    if (raw) out[spec.key as string] = raw
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Structural equality for arbitrary YAML values. `inlineFieldEqual` is `a === b`
 * for non-array kinds, which cannot compare the nested mappings and sequences an
 * unknown key may hold.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((v, i) => deepEqual(v, b[i]))
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const ae = Object.entries(a as Record<string, unknown>)
  const be = b as Record<string, unknown>
  if (ae.length !== Object.keys(be).length) return false
  return ae.every(([k, v]) => k in be && deepEqual(v, be[k]))
}

/**
 * The remainder of a node: every key outside the reserved vocabulary.
 * Returns `undefined` rather than `{}` when there is nothing to carry, so files
 * without unknown keys keep metadata objects byte-identical to before.
 */
export function unknownKeys(fields: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(fields)) {
    if (!RESERVED_KEYS.has(k)) out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Value equality for an inline field, comparing array fields structurally.
 *
 * A `string`-kind field goes through `scalarToString` on the way to its typed
 * value, so a bare numeric/boolean YAML scalar (`timezone: 0700`) is compared
 * through the same coercion: `collapse.ts`'s `authoredOrTyped` calls this with
 * a `RawScalar`'s UNCOERCED `.value` (a number, here) on one side and the
 * field's already-coerced typed value (a string) on the other, and `a === b`
 * alone can never see those as equal — discarding the box on every untouched
 * numeric/boolean-looking `string` field and re-emitting the coerced string
 * quoted (`0700` -> `"700"`) instead of the characters the file held. Idempotent
 * on an already-string value, so the `string`-vs-`string` comparisons this
 * function was already doing (typed value vs. typed value, no raw involved)
 * are unaffected.
 */
export function inlineFieldEqual(kind: InlineFieldKind, a: unknown, b: unknown): boolean {
  if (kind === 'groups') return deepEqual(a, b)
  if (kind === 'stringArray') return JSON.stringify(a) === JSON.stringify(b)
  if (kind === 'string') return scalarToString(a) === scalarToString(b)
  return a === b
}

// ── Metadata extraction ───────────────────────────────────────────────────────

/**
 * Coerce a raw YAML value expected to be scalar text to a string. Malformed
 * frontmatter (e.g. a nested mapping where a plain string was expected)
 * yields `undefined` instead of silently stringifying to `[object Object]`.
 */
export function scalarToString(v: unknown): string | undefined {
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return undefined
}

/** Read a scalar as a date, or null. Lives here, not in `dateUtils`, which imports this module. */
export function parseDateString(s: unknown): Date | null {
  if (!s) return null
  if (s instanceof Date) return isValid(s) ? s : null
  const str = scalarToString(s)
  if (str === undefined) return null
  const dm = str.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (dm) return new Date(+dm[1]!, +dm[2]! - 1, +dm[3]!)  // 3 capture groups, all matched
  const d = parseISO(str)
  return isValid(d) ? d : null
}

/** A `YYYY-MM-DD` day that exists: `2026-02-30` is not one. */
function isDay(raw: unknown): raw is string {
  return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) && isValid(parseISO(raw))
}

/** One `meanwhile:` element, or undefined when it isn't a list of people with an optional title. */
function parseGroup(raw: unknown): MeanwhileGroup | undefined {
  if (!isMapping(raw) || !Array.isArray(raw.participants) || raw.participants.length === 0) return undefined
  const participants = raw.participants.map(p => scalarToString(rawScalarValue(p)))
  if (!participants.every(p => p !== undefined)) return undefined
  const rawTitle = rawScalarValue(raw.title) ?? undefined
  const title = scalarToString(rawTitle)
  if (rawTitle !== undefined && title === undefined) return undefined
  const typed: MeanwhileGroup = title === undefined ? { participants } : { title, participants }
  const extra = Object.entries(raw).filter(([k, v]) => !deepEqual(v, (typed as unknown as Record<string, unknown>)[k]))
  return extra.length > 0 ? { ...typed, extra: Object.fromEntries(extra) } : typed
}

/** Every group of a `meanwhile:` value, or undefined when any of it can't be read. */
function parseGroups(raw: unknown): MeanwhileGroup[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const groups = raw.map(parseGroup)
  return groups.every(g => g !== undefined) ? groups : undefined
}

/** The YAML form of a `meanwhile` value — the inverse of `parseGroups`. */
export function groupsToYaml(groups: MeanwhileGroup[]): Record<string, unknown>[] {
  return groups.map(({ extra, ...typed }) => ({ ...typed, ...extra }))
}

/** Coerce a raw YAML value to the typed value for `spec`. */
/**
 * Only `kind` and `required` decide how a raw value is coerced, so this takes
 * the two fields structurally rather than the whole spec — which lets
 * `absentFieldValue` below be exported without exporting `InlineFieldSpec`.
 */
type FieldShape = { kind: InlineFieldKind; required?: boolean }

function parseInlineField(spec: FieldShape, raw: unknown): unknown {
  switch (spec.kind) {
    // An explicit YAML `null` means "this node has no value here" — which is
    // NOT the same as the key being absent, since an absent key inherits from
    // `defaults:` while `null` deliberately overrides it with nothing. Mapping
    // it to `undefined` is what makes an occurrence that stopped being a task
    // read back as untracked rather than as a third, meaningless state
    // (`done: null` used to survive as literal null, and `isTracked`'s
    // `!== undefined` then called it a task). See the data-integrity survey,
    // finding #2a-ii. A value of the wrong shape (a string, a number, an
    // unrecognised priority word) collapses the same way `null` does — the
    // typed field stays honest, and `malformedKnownFields` below routes the
    // original value into `extra` so it still round-trips (health survey
    // finding #1).
    case 'boolean':     return typeof raw === 'boolean' ? raw : undefined
    case 'retention':   return raw === 'keep' ? raw : undefined
    case 'day':         return isDay(raw) ? raw : undefined
    case 'priority':    return typeof raw === 'string' && (PRIORITIES as readonly string[]).includes(raw) ? raw : undefined
    // Each element is coerced independently, same rule as the `string` kind
    // below: a bare number/boolean is text that happens to look like one and
    // is kept, a nested mapping/sequence can't be represented as a string and
    // is dropped from the typed array (the untouched raw array still
    // round-trips via `extra` — see `malformedKnownFields`).
    case 'stringArray': return Array.isArray(raw)
      ? raw.map(scalarToString).filter((s): s is string => s !== undefined)
      : (spec.required ? [] : undefined)
    case 'groups':      return parseGroups(raw)
    case 'string':      return scalarToString(raw) ?? (spec.required ? '' : undefined)
  }
}

/**
 * The value a field reads back as when its key is absent from the YAML —
 * `[]`/`''` for a required field, `undefined` otherwise.
 *
 * This is half of the emit decision in `collapse.ts`: a key is only safe to
 * omit when omitting it round-trips to the value the node actually holds, and
 * for a node that inherits nothing, "what omitting gives you" is exactly this.
 */
export function absentFieldValue(spec: FieldShape): unknown {
  return parseInlineField(spec, undefined)
}

/**
 * Route a known field's raw value into `extra` when its shape didn't match the
 * registry's expected kind (e.g. `duration: [1, 2]`, `tags: "not-a-list"`,
 * `done: "yes-please"`, `priority: 7`, an `items` array holding a nested
 * mapping), instead of silently discarding it. The typed field still falls
 * back to its usual `undefined`/`''`/`[]`/filtered-array — domain types stay
 * honest — but the raw value survives a save under its own key, and
 * `fileMetaToYaml`/`occMetaToYaml` prefer it over the typed fallback on
 * emission.
 *
 * An explicit YAML `null` is never malformed for any kind — see the
 * null-handling note on `parseInlineField` — so every branch below excludes it.
 */
function malformedKnownFields(
  fields: Record<string, unknown>,
  specs: readonly InlineFieldSpec[],
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {}
  for (const spec of specs) {
    const raw = fields[spec.key]
    if ((rawScalarValue(raw) ?? null) === null) continue
    const malformed = spec.kind === 'string'      ? scalarToString(raw) === undefined
      : spec.kind === 'stringArray' ? !Array.isArray(raw) || raw.some(el => scalarToString(el) === undefined)
      : spec.kind === 'groups'      ? parseGroups(raw) === undefined
      : spec.kind === 'boolean'     ? typeof raw !== 'boolean'
      : spec.kind === 'retention'   ? raw !== 'keep'
      : spec.kind === 'day'         ? !isDay(raw)
      : !(PRIORITIES as readonly unknown[]).includes(raw)
    if (malformed) out[spec.key] = raw
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Merge two optional bags into one, or `undefined` when both are empty. */
function mergeBags(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  return a || b ? { ...a, ...b } : undefined
}

/**
 * Extract file-level metadata from raw YAML fields.
 *
 * `remainder` is the file's unknown-key bag. The caller supplies it because only
 * the parse pipeline knows whether the file root is itself an item (in which
 * case the root's unknown keys belong to that item, not to the file).
 */
export function extractFileMetadata(
  fields: Record<string, unknown>,
  remainder?: Record<string, unknown>,
): FileFields {
  // title/tags/items go through the same per-field/per-element coercion as
  // extractOccurrenceMetadata below — this used to hand-roll its own
  // Array.isArray(...) ? raw : [] check, which (unlike parseInlineField)
  // never validated array ELEMENTS, so a malformed `items:` list reached
  // `root.items` — the exact map wikilinks.ts/fileOccurrence.ts iterate —
  // untouched (health survey finding #1).
  const { plain, sources } = splitSources(fields)
  const meta = { body: scalarToString(plain.body) } as unknown as FileFields
  const sink = meta as unknown as Record<string, unknown>
  for (const spec of FILE_LEVEL_SPECS) {
    sink[spec.key as string] = parseInlineField(spec, plain[spec.key])
  }
  const malformed = malformedKnownFields(plain, FILE_LEVEL_SPECS)
  const extra = mergeBags(remainder, malformed)
  if (extra) meta.extra = extra
  const own = sourcesFor(sources, FILE_LEVEL_SPECS, malformed)
  if (own) meta.sources = own
  return meta
}

/** Extract occurrence-level metadata from the raw fields of a node or occurrence. */
export function extractOccurrenceMetadata(fields: Record<string, unknown>): OccurrenceMetadata {
  const { plain, sources } = splitSources(fields)
  const meta = {} as OccurrenceMetadata
  const sink = meta as unknown as Record<string, unknown>
  for (const spec of OCCURRENCE_FIELDS) {
    sink[spec.key] = parseInlineField(spec, plain[spec.key])
  }
  const malformed = malformedKnownFields(plain, OCCURRENCE_FIELDS)
  const extra = mergeBags(unknownKeys(plain), malformed)
  if (extra) meta.extra = extra
  const own = sourcesFor(sources, OCCURRENCE_FIELDS, malformed)
  if (own) meta.sources = own
  return meta
}
