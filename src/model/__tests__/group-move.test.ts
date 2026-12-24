import { describe, it, expect } from 'vitest'
import { planGroupMove } from '@/model/groupMove'
import { parseToStoreItems } from '@/model/storeItems'
import type { StoreData } from '@/model/storeOps'
import { entryKey, keySlug, keyVaultId } from '@/fileIO'
import type { Entry } from '@/types'

const HERE = '_device'
const THERE = 'family'
type File = { title: string; items?: string[]; body?: string }

function dataOf(vaults: Record<string, Record<string, File>>): StoreData {
  const entries = new Map<Entry['key'], Entry>()
  for (const [vaultId, files] of Object.entries(vaults)) {
    for (const [slug, { title, items = [], body = '' }] of Object.entries(files)) {
      const fm = { title, date: '2026-05-01', items, participants: ['Ana'] }
      const yaml = Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')
      const entry = parseToStoreItems(`${slug}.md`, `---\n${yaml}\n---\n\n${body}\n`, vaultId)
      entries.set(entry.key, entry)
    }
  }
  return { entries }
}

/** Move `slugs` (or everything) and return the results by old slug. */
function move(data: StoreData, slugs?: string[]) {
  const all = [...data.entries.keys()].filter(key => keyVaultId(key) === HERE)
  const plan = planGroupMove(data, slugs?.map(s => entryKey(HERE, s)) ?? all, THERE)
  return Object.fromEntries([...plan.keys.keys()].map(from => {
    const { key, root, items } = plan.relocate(data.entries.get(from)!)
    expect(key).toBe(plan.keys.get(from))
    expect(root).toMatchObject({ vaultId: THERE, fileSlug: keySlug(key) })
    expect(items.every(i => i.entryKey === key)).toBe(true)
    return [keySlug(from), { slug: keySlug(key), items: root.items, body: root.body, participants: items[0].metadata.participants }]
  }))
}

describe('planGroupMove', () => {
  it('keeps slugs, links and participants when nothing clashes', () => {
    const data = dataOf({ [HERE]: {
      errands: { title: 'Errands', body: 'See [[Stamps|those]].' },
      stamps:  { title: 'Stamps', items: ['[[errands]]'] },
    } })
    expect(move(data)).toEqual({
      errands: { slug: 'errands', items: [], body: 'See [[Stamps|those]].', participants: ['Ana'] },
      stamps:  { slug: 'stamps', items: ['[[errands]]'], body: undefined, participants: ['Ana'] },
    })
  })

  it('renames on a clash with the target and rewrites every link to it, keeping labels', () => {
    const data = dataOf({
      [HERE]: {
        errands: { title: 'Errands', body: '[[errands]] itself' },
        stamps:  { title: 'Stamps', items: ['[[errands]]', '[[Errands|x]]', 'errands'], body: 'a [[errands]] b [[Errands|label]] c [[gone]] [[Theirs]]' },
      },
      [THERE]: { errands: { title: 'Theirs' } },
    })
    expect(move(data)).toMatchObject({
      errands: { slug: 'errands-2', body: '[[errands-2]] itself' },
      stamps:  {
        slug: 'stamps',
        items: ['[[errands-2]]', '[[errands-2|x]]', 'errands-2'],
        body: 'a [[errands-2]] b [[errands-2|label]] c [[gone]] [[Theirs]]',
      },
    })
  })

  it('gives two entries of the group different slugs when a rename lands on another one', () => {
    const data = dataOf({
      [HERE]: {
        'a':   { title: 'A' },
        'a-2': { title: 'A second', items: ['[[a]]'], body: '[[a-2]]' },
      },
      [THERE]: { a: { title: 'Theirs' } },
    })
    expect(move(data)).toMatchObject({
      'a':   { slug: 'a-2' },
      'a-2': { slug: 'a-2-2', items: ['[[a-2]]'], body: '[[a-2-2]]' },
    })
  })

  it('rewrites a link by title that would find an unrelated file in the target', () => {
    const group = { 'shopping': { title: 'Groceries' }, 'milk': { title: 'Milk', items: ['[[Groceries]]'], body: '[[Groceries]]' } }
    const targets: Record<string, File>[] = [{ groceries: { title: 'Other' } }, { food: { title: 'groceries' } }]
    for (const theirs of targets) {
      expect(move(dataOf({ [HERE]: group, [THERE]: theirs })).milk)
        .toMatchObject({ items: ['[[shopping]]'], body: '[[shopping]]' })
    }
  })

  it('treats slugs differing only in case, unread files and unreadable ones as taken', () => {
    const data = dataOf({ [HERE]: { 'Trip': { title: 'T' }, 'b': { title: 'B' }, 'c': { title: 'C' } }, [THERE]: { trip: { title: 'x' } } })
    data.listedKeys = new Set([entryKey(THERE, 'B')])
    data.unreadableKeys = new Set([entryKey(THERE, 'c')])
    const moved = move(data)
    expect([moved.Trip!.slug, moved.b!.slug, moved.c!.slug]).toEqual(['Trip-2', 'b-2', 'c-2'])
  })

  it('leaves links to an entry that stays behind alone', () => {
    const data = dataOf({ [HERE]: { list: { title: 'List' }, task: { title: 'Task', items: ['[[list]]'] } }, [THERE]: { task: { title: 'x' } } })
    expect(move(data, ['task', 'missing'])).toMatchObject({ task: { slug: 'task-2', items: ['[[list]]'] } })
  })
})
