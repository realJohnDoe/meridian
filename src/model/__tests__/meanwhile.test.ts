import { describe, it, expect } from 'vitest'
import { applyEdit, moveEntryKey, toggleDone } from '@/model/storeOps'
import { expandRange } from '@/model/expansion'
import { parseToStoreItems } from '@/model/storeItems'
import type { EditFields } from '@/model'
import type { EditScope, Occurrence } from '@/types'
import { entryKey } from '@/fileIO'
import { assertCollapseTotality, assertSourceFidelity, dataOf, frontmatterOf, itemsOf, NEW_TARGET, rootsIn, rootsOf, serializeKey, serializeOnly, TEST_VAULT } from './helpers'
import type { StoreData } from '@/model'

const file = (yaml: string) => `---\n${yaml.trim()}\n---\n`
const load = (yaml: string): StoreData => {
  const { items, root } = parseToStoreItems('karate.md', file(yaml), TEST_VAULT)
  return dataOf(items, rootsOf(root))
}
const occsOf = (data: StoreData): Occurrence[] =>
  expandRange(itemsOf(data), rootsIn(data), new Date('2026-06-01'), new Date('2026-06-30'))
const groupsOn = (data: StoreData, date: string) => occsOf(data).find(o => o.date === date)?.metadata.meanwhile
/** What the file says after a save, read back. */
const reload = (data: StoreData): StoreData => {
  const { items, root } = parseToStoreItems('karate.md', serializeOnly(data), TEST_VAULT)
  return dataOf(items, rootsOf(root))
}

const SAM_MIA = { participants: ['sam', 'mia'] }
const GRANDMA = { participants: ['grandma', 'mia'] }

const SINGLE = `
title: Karate
date: "2026-06-01"
participants: [alex]
meanwhile:
  - participants: [sam, mia]
  - title: At Grandma's
    participants: [grandma, ben]
`
const WEEKLY = `
title: Karate
defaults:
  participants: [alex]
  done: false
  meanwhile:
    - participants: [sam, mia]
date: "2026-06-01"
repeat: { type: schedule, freq: weekly }
instances:
  - date: "2026-06-08"
    meanwhile:
      - participants: [grandma, mia]
        ride: "01"
  - date: "2026-06-15"
    meanwhile: []
`

describe('reading and writing meanwhile', () => {
  it('reads groups with and without a title', () => {
    expect(groupsOn(load(SINGLE), '2026-06-01')).toEqual([
      SAM_MIA, { title: "At Grandma's", participants: ['grandma', 'ben'] },
    ])
  })

  it('lets one date have other groups, or none', () => {
    const data = load(WEEKLY)
    expect(groupsOn(data, '2026-06-01')).toEqual([SAM_MIA])
    expect(groupsOn(data, '2026-06-08')).toEqual([{ ...GRANDMA, extra: { ride: expect.anything() as unknown } }])
    expect(groupsOn(data, '2026-06-15')).toEqual([])
    expect(groupsOn(data, '2026-06-22')).toEqual([SAM_MIA])
  })

  it.each([
    ['valid groups', '- participants: [sam, mia]\n  - title: Football\n    participants: [ben]'],
    ['unknown keys in a group', '- participants: [sam]\n    note: "yes"\n    ride: { seats: 01 }'],
    ['a numeric title and name', '- title: 2024\n    participants: [007, "mia"]'],
    ['an empty title', '- title:\n    participants: [sam]'],
    ['no groups', '[]'],
    ['text', 'Sam has Mia'],
    ['a scalar YAML would reformat', '007'],
    ['a mapping', '{ participants: [sam] }'],
    ['a group without people', '- participants: [sam]\n  - title: Football'],
    ['a nested name', '- participants: [{ name: 007 }]'],
  ])('round-trips %s', (_name, value) => {
    const source = file(`title: Karate\ndate: "2026-06-01"\nmeanwhile:\n  ${value}`)
    assertCollapseTotality('karate', source)
    assertSourceFidelity('karate', source)
  })

  it('reads a malformed value as no groups', () => {
    expect(groupsOn(load('title: Karate\ndate: "2026-06-01"\nmeanwhile: Sam has Mia'), '2026-06-01')).toBeUndefined()
  })
})

describe('edits leave meanwhile alone', () => {
  const fieldsOf = (o: Occurrence, over: Partial<EditFields>): EditFields => ({
    title: o.metadata.title, tags: [], items: [], body: '', participants: o.metadata.participants, meanwhile: [],
    tracked: true, done: false, priority: null, duration: '', repeat: null,
    scheduled: { date: o.date, time: o.time ?? '' }, ...over,
  })
  const SCOPES: EditScope[] = ['single', 'future', 'all']
  const CHANGES: [string, Partial<EditFields>][] = [
    ['title', { title: 'Judo' }],
    ['time', {}],
    ['participants', { participants: ['alex', 'kim'] }],
    ['done', { done: true }],
  ]
  const cases = SCOPES.flatMap(scope => CHANGES.flatMap(([name, over]) =>
    ['2026-06-08', '2026-06-15', '2026-06-22'].map(date => [name, scope, date, over] as const)))

  it.each(cases)('%s at scope %s, from %s', (name, scope, date, over) => {
    const data = load(WEEKLY)
    const occ = occsOf(data).find(o => o.date === date)!
    // At scope 'all' the form shows the series' own start.
    const day = scope === 'all' ? '2026-06-01' : date
    const fields = fieldsOf(occ, { scheduled: { date: day, time: name === 'time' ? '17:00' : '' }, ...over })
    const touched = new Set([name === 'time' ? 'scheduled' : name as keyof EditFields])
    const saved = reload(applyEdit(data, occ, scope, fields, NEW_TARGET, touched))
    for (const d of ['2026-06-01', '2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29']) {
      expect(groupsOn(saved, d), d).toEqual(groupsOn(data, d))
    }
  })

  it('ticking a date off keeps its groups', () => {
    const data = load(WEEKLY)
    for (const date of ['2026-06-08', '2026-06-22']) {
      const saved = reload(toggleDone(data, occsOf(data).find(o => o.date === date)!))
      expect(groupsOn(saved, date)).toEqual(groupsOn(data, date))
    }
  })

  it('keeps groups that arrived while the editor held an older occurrence', () => {
    const opened = occsOf(load('title: Karate\ndate: "2026-06-01"'))[0]!
    const saved = applyEdit(load(SINGLE), opened, 'single', fieldsOf(opened, { title: 'Judo' }), NEW_TARGET, new Set(['title']))
    expect(groupsOn(reload(saved), '2026-06-01')).toHaveLength(2)
  })
})

it.each([
  ['groups', '[{ participants: [sam, mia] }]'],
  ['a malformed value', 'Sam has Mia'],
])('moving to another vault clears %s', (_name, value) => {
  const data = load(`title: Karate\ndate: "2026-06-01"\nowner: kim\nmeanwhile: ${value}`)
  const to = entryKey('other', 'karate')
  const saved = serializeKey(moveEntryKey(data, entryKey(TEST_VAULT, 'karate'), to), to)
  expect(frontmatterOf(saved)).toEqual({ title: 'Karate', date: '2026-06-01', owner: 'kim' })
})

describe('editing meanwhile', () => {
  const BEN = [{ participants: ['ben'] }]
  const DATES = ['2026-06-01', '2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29']

  /** A save from `date` that changes only the groups. */
  function save(data: StoreData, date: string, scope: EditScope, meanwhile: EditFields['meanwhile']): StoreData {
    const occ = occsOf(data).find(o => o.date === date)!
    const fields: EditFields = {
      title: 'Karate', tags: [], items: [], body: '', participants: ['alex'], meanwhile,
      tracked: true, done: false, priority: null, duration: '', repeat: null,
      // At scope 'all' the form shows the series' own start.
      scheduled: { date: scope === 'all' ? '2026-06-01' : date, time: '' },
    }
    return reload(applyEdit(data, occ, scope, fields, NEW_TARGET, new Set(['meanwhile'])))
  }

  // At 'all', a date with groups of its own keeps them, as with participants.
  it.each<[EditScope, string[]]>([
    ['single', ['2026-06-22']],
    ['future', ['2026-06-22', '2026-06-29']],
    ['all',    ['2026-06-01', '2026-06-22', '2026-06-29']],
  ])('at scope %s changes only its dates', (scope, changed) => {
    const data = load(WEEKLY)
    for (const groups of [BEN, []]) {
      const saved = save(data, '2026-06-22', scope, groups)
      for (const d of DATES) {
        expect(groupsOn(saved, d) ?? [], d).toEqual(changed.includes(d) ? groups : groupsOn(data, d))
      }
    }
  })

  it.each<EditScope>(['single', 'all'])('writes no empty list on a single date at scope %s', scope => {
    for (const yaml of ['title: Karate\ndate: "2026-06-01"', SINGLE]) {
      expect(serializeOnly(save(load(yaml), '2026-06-01', scope, []))).not.toContain('meanwhile')
    }
  })

  it('replaces a value the model could not read', () => {
    const data = load('title: Karate\ndate: "2026-06-01"\nmeanwhile: Sam has Mia')
    expect(groupsOn(save(data, '2026-06-01', 'all', BEN), '2026-06-01')).toEqual(BEN)
  })
})
