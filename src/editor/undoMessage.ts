import type { Entry, Roots } from '@/types'
import { resolveWikilink } from '@/wikilinks'
import { parseItemEntry } from './items'
import { FIELD_LABELS } from './save'

/** `the priority` → `Priority`. */
const named = (label: string) => label.replace(/^the /, '').replace(/^./, c => c.toUpperCase())
const label = (field: keyof typeof FIELD_LABELS) => named(FIELD_LABELS[field])

/** How a list line reads: the task's text, or the linked entry's title. */
function itemName(raw: string, roots: Roots, vaultId: string): string {
  const item = parseItemEntry(raw)
  if (item.kind === 'task') return item.text
  const key = resolveWikilink(item.ref, roots, vaultId)
  return (key && roots.get(key)?.title) || item.ref
}

/** Which checklist lines an undo put back, took out, ticked or changed. */
function listMessages(was: string[], now: string[], roots: Roots, vaultId: string): string[] {
  const name = (raw: string) => itemName(raw, roots, vaultId)
  const without = (from: string[], other: string[]) => {
    const left = [...other]
    return from.filter(raw => { const i = left.indexOf(raw); if (i >= 0) left.splice(i, 1); return i < 0 })
  }
  const gone = without(was, now)
  const back = without(now, was)
  const msgs: string[] = []
  const same = (a: string, b: string) => {
    const x = parseItemEntry(a), y = parseItemEntry(b)
    return x.kind === 'task' && y.kind === 'task' ? x.text === y.text : x.kind === 'link' && y.kind === 'link' && x.ref === y.ref
  }
  if (gone.length === 1 && back.length === 1) {
    const [g, b] = [gone[0]!, back[0]!]
    if (same(g, b)) return [`${(parseItemEntry(b) as { done: boolean }).done ? 'Ticked' : 'Unticked'} ${name(b)}`]
    return [`Edit to ${name(b)} undone`]
  }
  for (const raw of gone) msgs.push(`Removed ${name(raw)}`)
  for (const raw of back) msgs.push(`Restored ${name(raw)}`)
  if (msgs.length === 0 && was.some((raw, i) => raw !== now[i])) msgs.push('Order restored')
  return msgs
}

const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)

/**
 * What an undo took back, for its toast: `current` is the entry before the undo,
 * `restored` after it. The description is left out: CodeMirror's own undo does it.
 */
export function describeUndo(current: Entry, restored: Entry, roots: Roots): string[] {
  const msgs = listMessages(current.root.items, restored.root.items, roots, restored.root.vaultId)
  if (differs(current.root.title, restored.root.title)) msgs.push(`${label('title')} restored`)
  if (differs(current.root.tags, restored.root.tags)) msgs.push(`${label('tags')} restored`)
  const fields: Array<[keyof typeof FIELD_LABELS, ...string[]]> = [
    ['done', 'done'], ['priority', 'priority'], ['participants', 'participants'], ['meanwhile', 'meanwhile'],
    ['duration', 'duration'], ['scheduled', 'date', 'time'], ['repeat', 'repeat'],
  ]
  const changed = new Set<string>()
  for (const now of current.items) {
    const before = restored.items.find(i => i.id === now.id)
    if (!before) continue
    for (const [field, ...keys] of fields) {
      const read = (i: Entry['items'][number]) => { const o: Record<string, unknown> = { ...i, ...i.metadata }; return keys.map(k => o[k]) }
      if (differs(read(now), read(before))) changed.add(field)
    }
  }
  for (const [field] of fields) if (changed.has(field)) msgs.push(`${label(field)} restored`)
  return msgs
}
