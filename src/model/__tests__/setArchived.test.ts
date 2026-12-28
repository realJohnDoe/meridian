/**
 * The store op behind archiving — plans/archived-entries.md PR 2.
 *
 * Persistence (what gets written to the file) and the editor/dialog wiring
 * are covered where they live, in src/editor/save.test.ts — this file is the
 * pure domain half: only the root changes, no other entry is touched, and
 * clearing the flag drops the key rather than writing `archived: false`.
 */
import { describe, it, expect } from 'vitest'
import { parseToStoreItems } from '@/model/storeItems'
import { applyEdit, setArchived, setRetention } from '@/model/storeOps'
import type { EditFields, StoreData } from '@/model/storeOps'
import { dataOf, itemsOf, NEW_TARGET, rootsIn, serializeOnly } from './helpers'
import { entryKey } from '@/fileIO'
import { expandRange } from '@/model/expansion'
import type { Occurrence, Roots } from '@/types'

const VAULT = 'work'
const k = (slug: string) => entryKey(VAULT, slug)

/** Parse `yaml` into `slug`, appending to a growing snapshot — same shape as move-entry.test.ts's `add`. */
function add(data: StoreData, slug: string, yaml: string): StoreData {
  const parsed = parseToStoreItems(`${slug}.md`, yaml, VAULT)
  const roots: Roots = new Map(rootsIn(data))
  roots.set(k(slug), parsed.root)
  return dataOf([...itemsOf(data), ...parsed.items], roots)
}

const ALPHA_YAML = `---
title: Project Alpha
tags: [work]
date: "2026-05-01"
items:
  - "[[beta-notes]]"
---
`

const BETA_YAML = `---
title: Beta Notes
date: "2026-05-04"
---
`

describe('setArchived', () => {
  it('sets archived: true on the entry\'s root', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML)
    const next = setArchived(data, k('project-alpha'), true)
    expect(next.entries.get(k('project-alpha'))?.root.archived).toBe(true)
  })

  it('writes archivedAt with it, and removes both on unarchive', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML)
    const next = setArchived(data, k('project-alpha'), true, new Date(2026, 1, 3, 23, 30))
    expect(serializeOnly(next)).toMatch(/archivedAt: "?2026-02-03/)
    expect(serializeOnly(setArchived(next, k('project-alpha'), false))).not.toMatch(/archived/)
  })

  it('replaces or removes an unreadable archivedAt, which would shadow the new one', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML.replace('date:', 'archivedAt: last week\ndate:'))
    const next = setArchived(data, k('project-alpha'), true, new Date(2026, 1, 3))
    expect(serializeOnly(next)).toMatch(/archivedAt: "?2026-02-03/)
    expect(serializeOnly(setArchived(data, k('project-alpha'), false))).not.toMatch(/archivedAt/)
  })

  // The trap: an absent key and archived: false are not the same on save
  // (a non-required boolean's absent-value default is `undefined`, not
  // `false`), so unarchiving has to drop the key entirely — never leave
  // `false` sitting there.
  it('clearing drops the key entirely rather than setting archived: false', () => {
    let data = add(dataOf([]), 'project-alpha', ALPHA_YAML)
    data = setArchived(data, k('project-alpha'), true)

    const next = setArchived(data, k('project-alpha'), false)

    expect(next.entries.get(k('project-alpha'))?.root).not.toHaveProperty('archived')
  })

  it('touches only the target entry — its items stay the same object, and other entries are untouched', () => {
    let data = add(dataOf([]), 'project-alpha', ALPHA_YAML)
    data = add(data, 'beta-notes', BETA_YAML)
    const beforeItems = data.entries.get(k('project-alpha'))!.items
    const beforeBeta   = data.entries.get(k('beta-notes'))

    const next = setArchived(data, k('project-alpha'), true)

    expect(next.entries.get(k('project-alpha'))?.items).toBe(beforeItems)
    expect(next.entries.get(k('beta-notes'))).toBe(beforeBeta)
  })

  it('carries every other root field over verbatim — archiving is not an edit of the file\'s contents', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML)
    const next = setArchived(data, k('project-alpha'), true)
    const root = next.entries.get(k('project-alpha'))!.root
    expect(root.title).toBe('Project Alpha')
    expect(root.tags).toEqual(['work'])
    expect(root.items).toEqual(['[[beta-notes]]'])
  })

  it('is a no-op for an entry that is not there', () => {
    const data = dataOf([])
    expect(setArchived(data, k('missing'), true)).toBe(data)
  })
})

// An edit rebuilds the file root, so `archived` has to be carried through it
// the same way `extra` and `fileConvention` are — or editing an archived entry
// silently unarchives it. The absent key must stay absent through an edit too.
describe('archived survives an edit', () => {
  const occOn = (data: StoreData): Occurrence =>
    expandRange(itemsOf(data), rootsIn(data), new Date('2026-01-01'), new Date('2026-12-31'))[0]!

  const editFields = (occ: Occurrence, over: Partial<EditFields>): EditFields => {
    const m = occ.metadata
    return {
      title: m.title, tags: m.tags, items: m.items, participants: m.participants, meanwhile: m.meanwhile ?? [],
      body: m.body ?? '', tracked: false, done: false, priority: null,
      scheduled: occ.date ? { date: occ.date, time: occ.time ?? '' } : null,
      duration: '', repeat: null, ...over,
    }
  }

  const ARCHIVED_YAML = `---
title: Project Alpha
date: "2026-05-01"
archived: true
---
`

  it('editing the title of an archived entry keeps archived: true', () => {
    const data = add(dataOf([]), 'project-alpha', ARCHIVED_YAML)
    const occ = occOn(data)
    const next = applyEdit(data, occ, 'single', editFields(occ, { title: 'Project Beta' }), NEW_TARGET)
    expect(next.entries.get(k('project-alpha'))?.root.archived).toBe(true)
  })

  it.each(['2026-05-02', '2026-02-30', 'last week', '20260502', '[2026-05-02]'])('editing the title keeps archivedAt: %s', value => {
    const data = add(dataOf([]), 'project-alpha', ARCHIVED_YAML.replace('archived:', `archivedAt: ${value}\narchived:`))
    expect(data.entries.get(k('project-alpha'))?.root.archivedAt).toBe(value === '2026-05-02' ? value : undefined)
    const occ = occOn(data)
    const next = applyEdit(data, occ, 'single', editFields(occ, { title: 'Project Beta' }), NEW_TARGET)
    expect(parseToStoreItems('a.md', serializeOnly(next), VAULT).root).toMatchObject(
      value === '2026-05-02' ? { archivedAt: value } : { extra: { archivedAt: expect.anything() as unknown } })
  })

  it('an edit to an entry without the key does not add one', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML)
    const occ = occOn(data)
    const next = applyEdit(data, occ, 'single', editFields(occ, { title: 'Project Beta' }), NEW_TARGET)
    expect(serializeOnly(next)).not.toMatch(/archived/)
  })

  it('editing the title keeps retention: keep', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML.replace('date:', 'retention: keep\ndate:'))
    const occ = occOn(data)
    const next = applyEdit(data, occ, 'single', editFields(occ, { title: 'Project Beta' }), NEW_TARGET)
    expect(next.entries.get(k('project-alpha'))?.root.retention).toBe('keep')
    expect(serializeOnly(next)).toMatch(/retention: keep/)
  })

  it('setRetention writes keep and choosing Archive removes the key', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML)
    const kept = setRetention(data, k('project-alpha'), true)
    expect(serializeOnly(kept)).toMatch(/retention: keep/)
    expect(serializeOnly(setRetention(kept, k('project-alpha'), false))).not.toMatch(/retention/)
  })

  it('an unrecognised retention value round-trips and is not typed', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML.replace('date:', 'retention: delete\ndate:'))
    expect(data.entries.get(k('project-alpha'))?.root.retention).toBeUndefined()
    expect(serializeOnly(data)).toMatch(/retention: delete/)
    expect(serializeOnly(setRetention(data, k('project-alpha'), true))).toMatch(/retention: keep/)
    expect(serializeOnly(setRetention(data, k('project-alpha'), true))).not.toMatch(/delete/)
  })

  it('a hand-written archived: false survives an edit', () => {
    const data = add(dataOf([]), 'project-alpha', ALPHA_YAML.replace('date:', 'archived: false\ndate:'))
    const occ = occOn(data)
    const next = applyEdit(data, occ, 'single', editFields(occ, { title: 'Project Beta' }), NEW_TARGET)
    expect(serializeOnly(next)).toMatch(/archived: false/)
  })
})
