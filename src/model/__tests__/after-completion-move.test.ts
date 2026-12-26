import { describe, it, expect } from 'vitest'
import { parseFixture, rootsOf, NEW_TARGET, TEST_VAULT, keyOf, dataOf, itemsOf, rootsIn, serializeOnly } from './helpers'
import { applyEdit } from '@/model/storeOps'
import { parseToStoreItems } from '@/model/storeItems'
import type { EditFields, StoreData } from '@/model/storeOps'
import { expandRange } from '@/model/expansion'
import type { Occurrence, Roots, StoreItem } from '@/types'

function fixtureData(name: string): StoreData {
  const parsed = parseFixture(name)
  return dataOf(parsed.items, rootsOf(parsed.root))
}

const FROM = new Date('2026-01-01')
const TO   = new Date('2026-12-31')

function occOn(items: StoreItem[], roots: Roots, dateISO: string): Occurrence {
  const occ = expandRange(items, roots, FROM, TO).find(o => o.date === dateISO)
  if (!occ) throw new Error(`no occurrence on ${dateISO}`)
  return occ
}

function datesIn(data: StoreData, monthPrefix: string): string[] {
  return expandRange(itemsOf(data), rootsIn(data), FROM, TO)
    .filter(o => o.date.startsWith(monthPrefix))
    .map(o => o.date)
}

function editFields(occ: Occurrence, over: Partial<EditFields> = {}): EditFields {
  const m = occ.metadata
  return {
    title: m.title, tags: m.tags, items: m.items, participants: m.participants, meanwhile: m.meanwhile ?? [],
    body: m.body ?? '', tracked: m.done !== undefined, done: m.done ?? false,
    priority: m.priority ?? null,
    scheduled: occ.date ? { date: occ.date, time: occ.time ?? '' } : null,
    duration: m.duration ?? '', repeat: null,
    ...over,
  }
}

describe('after_completion: the projected next slot', () => {
  it('reports source "generated" even once materialised as an instance row', () => {
    const data = fixtureData('after-completion-materialised')
    // 2026-07-09 is done, interval is 2 weeks -> 2026-07-23 is the projected slot,
    // and it already exists as a bare instance row.
    expect(occOn(itemsOf(data), rootsIn(data), '2026-07-23').source).toBe('generated')
    // A row that is not on the projected slot stays explicit.
    expect(occOn(itemsOf(data), rootsIn(data), '2026-07-09').source).toBe('explicit')
  })

  it('honours a date-only exclusion stub on a timed series', () => {
    const data = fixtureData('after-completion-timed')
    expect(datesIn(data, '2026-07')).toEqual(['2026-07-09', '2026-07-23'])

    // A hand-written, date-only `excluded` stub must suppress the 09:00 slot.
    const withStub: StoreData = dataOf(
      [...itemsOf(data), {
        date: '2026-07-23', time: null, source: 'explicit' as const, excluded: true,
        entryKey: keyOf('after-completion-timed'), id: 'stub',
        ownerId: itemsOf(data).find(i => 'repeat' in i)!.id,
        metadata: { participants: [] },
      }],
      rootsIn(data),
    )
    expect(datesIn(withStub, '2026-07')).toEqual(['2026-07-09'])
  })
})

describe('after_completion: moving the projected occurrence', () => {
  it('suppresses the old slot instead of leaving a duplicate behind', () => {
    let data = fixtureData('after-completion-materialised')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-07-23')

    data = applyEdit(data, occ, 'single', editFields(occ, { scheduled: { date: '2026-07-24', time: '' } }), NEW_TARGET)

    expect(datesIn(data, '2026-07')).toEqual(['2026-07-09', '2026-07-24'])
    expect(serializeOnly(data)).toContain(
      '  - date: 2026-07-23\n    excluded: true',
    )
  })

  // Nothing done yet, so the only occurrence is the series' own anchor — which
  // the root emits whether or not a row backs it, exactly like the projected
  // slot. Moving it used to leave the anchor standing beside the moved copy.
  it('suppresses the anchor when the first occurrence of a fresh series is moved', () => {
    const parsed = parseToStoreItems('fresh.md', '---\ntitle: Fresh\ndone: false\ndate: 2026-07-01\nrepeat:\n  type: after_completion\n  interval: 1 week\n---\n', TEST_VAULT)
    let data = dataOf(parsed.items, rootsOf(parsed.root))
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-07-01')
    expect(occ.source).toBe('generated')

    data = applyEdit(data, occ, 'single', editFields(occ, { scheduled: { date: '2026-07-03', time: '' } }), NEW_TARGET)

    expect(datesIn(data, '2026-07')).toEqual(['2026-07-03'])
  })

  it('is idempotent when the editor replays the move with its pinned occurrence', () => {
    let data = fixtureData('after-completion-materialised')
    // useEntryEditor pins entry.item for the whole session, so every later save
    // (autosave, flush on close) replays the move with the same pre-move occurrence.
    const pinned = occOn(itemsOf(data), rootsIn(data), '2026-07-23')
    const move = () => {
      data = applyEdit(data, pinned, 'single', editFields(pinned, { scheduled: { date: '2026-07-24', time: '' } }), NEW_TARGET)
    }
    move()
    move()
    move()

    expect(datesIn(data, '2026-07')).toEqual(['2026-07-09', '2026-07-24'])
  })

  it('also stays idempotent for a purely virtual occurrence', () => {
    let data = fixtureData('after-completion-timed')
    const pinned = occOn(itemsOf(data), rootsIn(data), '2026-07-23')
    expect(pinned.source).toBe('generated')
    const move = () => {
      data = applyEdit(data, pinned, 'single', editFields(pinned, { scheduled: { date: '2026-07-24', time: '09:00' } }), NEW_TARGET)
    }
    move()
    move()

    expect(datesIn(data, '2026-07')).toEqual(['2026-07-09', '2026-07-24'])
  })
})
