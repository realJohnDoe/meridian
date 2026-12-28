/**
 * Three-way merges — this module's answer to "both sides changed".
 *
 * Two of them, at two layers, doing the same thing to the same domain:
 *
 *  - `mergeFileContent` merges two divergent *files* against the common
 *    ancestor the local edit was made from. Used by `resolveCollision` before
 *    it falls back to writing a conflict copy.
 *  - `mergeEditFields` merges an editor's *proposed fields* against the
 *    snapshot that editor loaded. Used by `saveNode` so a save writes only
 *    what the user actually touched, instead of every field the editor happens
 *    to be holding.
 *
 * They share one rule, which is the whole idea: **a side that did not change a
 * value has no opinion about it.** Take the side that moved; take either when
 * both moved to the same value; refuse only when both moved to different ones.
 * Without an ancestor there is no way to tell "did not change" from "changed to
 * exactly this", which is why both entry points need a base and why
 * `mergeFileContent` returns null rather than guessing when it has none.
 *
 * Deliberately no textual (diff3) merge of the body: two people typing in the
 * same prose at the same time is a real overlap, and inventing an interleaving
 * for it is worse than handing both versions back. Frontmatter is merged
 * key-by-key because its keys *are* independent fields — which is the case
 * this module exists for (one person reschedules a task while another writes
 * its description). The `items` checklist goes one level further and merges
 * line by line (`mergeItems`): it is the field two people share a shopping
 * list through, and one adding a line while the other ticks another is not an
 * overlap. A series' `instances` merge per date (`mergeInstances`) for the same
 * reason — two devices ticking different days of one recurring task — as long
 * as neither side changed the schedule they hang off.
 */

import { loadFile, rawScalarValue } from '@/fileIO'
import { saveFile } from './inheritance'
import type { EditFields } from './storeOps'
import { yamlKeyRole } from './fieldRegistry'

/**
 * Structural equality for parsed-YAML values and editor field values alike:
 * scalars, arrays, and plain objects. Both callers compare values that came
 * out of `yamlParse` or out of the editor's own state, so there is nothing
 * exotic (Date, Map, class instance) to handle — and `undefined` compares
 * equal to `undefined`, which is what makes "absent on both sides" a
 * non-change rather than a conflict.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  }
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  const aKeys = Object.keys(ao)
  const bKeys = Object.keys(bo)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every(k => Object.hasOwn(bo, k) && sameValue(ao[k], bo[k]))
}

/**
 * Pick the winning value for one key. `undefined` means "the key is absent on
 * that side", so a deletion merges exactly like any other change.
 * Null = the two sides changed the same key to different values.
 */
function pickValue(base: unknown, local: unknown, remote: unknown): { value: unknown } | null {
  const localMoved  = !sameValue(base, local)
  const remoteMoved = !sameValue(base, remote)
  if (localMoved && remoteMoved) {
    return sameValue(local, remote) ? { value: local } : null
  }
  return { value: localMoved ? local : remote }
}

/**
 * Merge two frontmatter objects key-by-key.
 *
 * Key order follows `base` first, then keys only one side added — so a merge
 * doesn't reshuffle a file the user has never seen reshuffled. (`saveFile`
 * re-orders `defaults`/`instances` on its own regardless; everything between
 * them keeps insertion order.)
 */
function mergeRawNodes(
  base:   Record<string, unknown>,
  local:  Record<string, unknown>,
  remote: Record<string, unknown>,
): Record<string, unknown> | null {
  // A series' rule, its anchor and its overrides are one shape: overrides hang
  // off the dates the rule generates. So a new rule (or anchor) on one side
  // can't be merged key by key with the other side's overrides — one could
  // land on a date the merged rule no longer produces — nor with the other
  // side's own rule change, which could combine into a schedule neither saw.
  const moved = (side: typeof base, key: string) => !sameValue(base[key], side[key])
  const reshaped = (side: typeof base) => moved(side, 'repeat') || moved(side, 'date')
  const clash = (a: typeof base, b: typeof base) => reshaped(a) && (reshaped(b) || moved(b, 'instances'))
  const isRule = [base, local, remote].some(n => 'repeat' in n)
  if (isRule && (clash(local, remote) || clash(remote, local))) return null

  const out: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    const picked = pickValue(base[key], local[key], remote[key])
      ?? (key === 'items' ? mergeItems(base[key], local[key], remote[key]) : null)
      ?? (key === 'archivedAt' ? laterDay(local[key], remote[key]) : null)
      ?? (key === 'instances' ? mergeInstances(base, local, remote) : null)
    if (!picked) return null
    if (picked.value !== undefined) out[key] = picked.value
  }
  return out
}

/**
 * Both sides archived the entry, on different days: the later one, which
 * deletes it last. Not an overlap worth a conflict copy.
 */
function laterDay(local: unknown, remote: unknown): { value: unknown } | null {
  const [l, r] = [rawScalarValue(local), rawScalarValue(remote)]
  if (typeof l !== 'string' || typeof r !== 'string') return null
  return { value: l > r ? local : remote }
}

/**
 * A checklist line's identity across versions: its text without the checkbox,
 * so ticking a box is an edit to that line rather than a new one.
 */
const lineId = (line: string) => line.trim().replace(/^\[[ xX]\]\s+/, '')

const isLines = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')

/**
 * Merge an `items` checklist line by line, with `pickValue`'s rule applied to
 * each line: lines added, removed or ticked on either side all survive.
 *
 * Null — the conflict copy — when both sides changed the same line to
 * different things (one ticked it, the other renamed it), when both reordered
 * the list, or when a side holds the same line twice, so there is no identity
 * to match on. Order follows the side that reordered, else the remote's; a
 * line the other side added goes in after the line it followed there.
 */
function mergeItems(base: unknown, local: unknown, remote: unknown): { value: string[] } | null {
  if (!isLines(base) || !isLines(local) || !isLines(remote)) return null
  const index = (lines: string[]) => {
    const byId = new Map(lines.map(l => [lineId(l), l]))
    return byId.size === lines.length ? byId : null
  }
  const b = index(base), l = index(local), r = index(remote)
  if (!b || !l || !r) return null

  const reordered = (side: Map<string, string>) => {
    const kept = [...side.keys()].filter(id => b.has(id))
    const was  = [...b.keys()].filter(id => side.has(id))
    return kept.some((id, i) => id !== was[i])
  }
  const localReordered = reordered(l)
  if (localReordered && reordered(r)) return null
  const [frame, other] = localReordered ? [l, r] : [r, l]

  // Every line the other side holds gets a slot, not only its additions: one
  // the frame deleted still has to reach `pickValue`, which drops it if the
  // other side left it alone and refuses if it ticked it.
  const order = [...frame.keys()]
  let at = -1
  for (const id of other.keys()) {
    if (frame.has(id)) at = order.indexOf(id)
    else order.splice(++at, 0, id)
  }

  const out: string[] = []
  for (const id of order) {
    const picked = pickValue(b.get(id), l.get(id), r.get(id))
    if (!picked) return null
    if (picked.value !== undefined) out.push(picked.value as string)
  }
  return { value: out }
}

const isNodes = (v: unknown): v is Record<string, unknown>[] =>
  v === undefined || (Array.isArray(v) && v.every(x => typeof x === 'object' && x !== null && !Array.isArray(x)))

/**
 * Merge a series' `instances` by `date`, each matched one through
 * `mergeRawNodes` — so ticking different occurrences on two devices is not an
 * overlap. A leg of a split series is an instance like any other, so this
 * recurses into its own overrides, and `mergeRawNodes`' rule-change guard
 * applies per leg: a `future` split caps one leg's `repeat` and re-homes its
 * later overrides, which refuses against the other side's tick on that leg.
 *
 * Null — the conflict copy — when a side added or removed a leg, or has a
 * dateless or duplicated date, so there is no identity to match on.
 */
function mergeInstances(
  base: Record<string, unknown>, local: Record<string, unknown>, remote: Record<string, unknown>,
): { value: unknown } | null {
  const [bi, li, ri] = [base.instances, local.instances, remote.instances]
  if (!isNodes(bi) || !isNodes(li) || !isNodes(ri)) return null
  const index = (nodes: Record<string, unknown>[] = []) => {
    const byDate = new Map(nodes.map(n => [rawScalarValue(n.date), n]))
    const ok = byDate.size === nodes.length
      && nodes.every(n => typeof rawScalarValue(n.date) === 'string')
    return ok ? byDate : null
  }
  const b = index(bi), l = index(li), r = index(ri)
  if (!b || !l || !r) return null

  const out: Record<string, unknown>[] = []
  for (const date of new Set([...b.keys(), ...l.keys(), ...r.keys()])) {
    const [bn, ln, rn] = [b.get(date), l.get(date), r.get(date)]
    // A leg added or removed on one side is a new schedule shape, not an edit.
    if ((!bn || !ln || !rn) && [bn, ln, rn].some(n => n && 'repeat' in n)) return null
    // Both sides hold it: merge field by field — against an empty base when
    // both added it, since ticking a day and re-prioritising it each write a
    // fresh override for the same date.
    if (ln && rn) {
      const merged = mergeRawNodes(bn ?? {}, ln, rn)
      if (!merged) return null
      out.push(merged)
    } else {
      const picked = pickValue(bn, ln, rn)
      if (!picked) return null
      if (picked.value !== undefined) out.push(picked.value as Record<string, unknown>)
    }
  }
  return { value: out.length > 0 ? out : undefined }
}

/** Merge two bodies whole — see the no-diff3 note at the top of this file. */
function mergeBody(base: string, local: string, remote: string): string | null {
  if (local === remote) return local
  if (local === base)   return remote
  if (remote === base)  return local
  return null
}

/**
 * Merge a local and a remote version of one file against `base` — the content
 * the local edit was made from.
 *
 * Returns the merged file, or null when the two sides genuinely overlap (the
 * same frontmatter key, `items` line or occurrence override set to two
 * different values, a schedule change racing any other schedule or override
 * change, or both bodies edited).
 * Null is not a failure: it is the signal that a conflict copy is the honest
 * outcome, and it is what the caller falls back to.
 *
 * The result is serialised through `saveFile`, exactly as an ordinary save
 * would be, so a merge introduces no formatting the app doesn't already
 * produce. The remote's `FileConvention` is carried over rather than the
 * local's, because the remote is the version that keeps the path.
 */
export function mergeFileContent(
  path:   string,
  base:   string,
  local:  string,
  remote: string,
): string | null {
  if (local === remote) return local
  const b = loadFile(path, base, yamlKeyRole)
  const l = loadFile(path, local, yamlKeyRole)
  const r = loadFile(path, remote, yamlKeyRole)

  const rawNode = mergeRawNodes(b.rawNode, l.rawNode, r.rawNode)
  if (rawNode === null) return null
  const body = mergeBody(b.body, l.body, r.body)
  if (body === null) return null

  return saveFile(rawNode, body, r.convention)
}

/**
 * The fields an editor save is allowed to carry. Spelt as a record so a field
 * added to `EditFields` is a compile error here until someone decides whether
 * an editor owns it — the alternative (`Object.keys` over one of the arguments)
 * would silently start writing new fields blind, which is the exact behaviour
 * `mergeEditFields` exists to remove.
 */
export const EDIT_FIELD_KEYS = Object.keys({
  title: true, body: true, tags: true, items: true, participants: true, meanwhile: true,
  tracked: true, done: true, priority: true, scheduled: true, duration: true, repeat: true,
} satisfies Record<keyof EditFields, true>) as Array<keyof EditFields>

/**
 * Which of `EDIT_FIELD_KEYS` differ between `base` and `next` — the load-time
 * snapshot versus what the editor is now proposing. The same predicate
 * `mergeEditFields` uses to decide what to write, exposed on its own for a
 * caller that needs to know *which* fields changed, not just their merged
 * values.
 *
 * `storeOps.ts` uses this to scope its `extra`-bag strip to the field a save
 * is actually writing a fresh typed value for, rather than every registry
 * field regardless of whether this edit touched it — see the "Metadata
 * constructors" note there. Untouched fields must keep whatever raw value an
 * earlier malformed write parked in `extra`, or a save the user made to one
 * field silently deletes their hand-authored value for an unrelated one.
 */
export function changedEditFields(base: EditFields, next: EditFields): ReadonlySet<keyof EditFields> {
  const changed = new Set<keyof EditFields>()
  for (const key of EDIT_FIELD_KEYS) {
    if (!sameValue(base[key], next[key])) changed.add(key)
  }
  return changed
}

/**
 * Apply the fields `next` changed relative to `base` onto `current`.
 *
 * `base` is what the editor loaded, `next` is what it is proposing, `current`
 * is what the store holds right now — which is not the same thing as `base`
 * the moment anything else has written to this entry (a sync pulling a change
 * from another device, another tab, a checkbox toggled from the agenda).
 *
 * Without this, every save writes all eleven fields from the editor's own
 * snapshot, so changing one field silently reverts every other field that
 * moved underneath it — and on a synced vault that revert is a push, which the
 * other device then sees as a change to push back. Restricting the write to
 * the fields the user actually touched is what stops two devices undoing each
 * other in a loop.
 */
export function mergeEditFields(base: EditFields, next: EditFields, current: EditFields): EditFields {
  const out = { ...current }
  for (const key of changedEditFields(base, next)) {
    // Each key's value type is preserved across this assignment; the
    // narrowing TypeScript can't do over a union of keys is the only reason
    // this needs a cast at all.
    (out as Record<string, unknown>)[key] = next[key]
  }
  return out
}

/**
 * The two halves of `mergeEditFields`'s verdict, said out loud — for an editor
 * that wants to *react* to what moved underneath it rather than only write the
 * right thing at the end.
 *
 * Same three-way rule, same ancestor: `base` is what the editor loaded, `local`
 * is what it is holding now, `remote` is what the store holds now.
 *
 *  - `untouchedRemoteChanges` — fields only the other side moved. Nothing the
 *    user did is at stake in them, so an editor can adopt them on the spot and
 *    show the change live. Returned as a partial rather than a whole
 *    `EditFields` precisely so a caller can decline some of them: a text field
 *    with a cursor in it is not always safe to replace under the user's hands.
 *  - `overlappingFields` — fields both sides moved, to different values. These
 *    are the genuine conflicts, and the only ones: `mergeEditFields` resolves
 *    them in the local side's favour, silently, which is right for the write
 *    and wrong for the user, who should hear that something of theirs won a
 *    race it was never told about.
 *
 * Together they partition every key `mergeEditFields` considers into "adopt",
 * "conflict", and "nobody moved it / only we did" — the third needing nothing.
 */
export function untouchedRemoteChanges(
  base: EditFields, local: EditFields, remote: EditFields,
): Partial<EditFields> {
  const out: Partial<EditFields> = {}
  for (const key of EDIT_FIELD_KEYS) {
    if (sameValue(base[key], local[key]) && !sameValue(base[key], remote[key])) {
      (out as Record<string, unknown>)[key] = remote[key]
    }
  }
  return out
}

/** See `untouchedRemoteChanges`. Order follows `EDIT_FIELD_KEYS`, so a report
 *  built from it reads the same way twice. */
export function overlappingFields(
  base: EditFields, local: EditFields, remote: EditFields,
): Array<keyof EditFields> {
  return EDIT_FIELD_KEYS.filter(key =>
    !sameValue(base[key], local[key])
    && !sameValue(base[key], remote[key])
    && !sameValue(local[key], remote[key]),
  )
}
