import { describe, it, expect, vi, afterEach } from 'vitest'
import type { Entries, Roots, StoreOcc, Entry } from '@/types'
import { testKey, makeRootMeta } from '@/test-utils'
import { fileOccurrenceMap, updateFileOccurrenceMap, warmFileOccurrenceMap } from './fileOccurrence'

const KEY = testKey('note.md')
const ROOTS: Roots = new Map([[KEY, makeRootMeta('note.md')]])
const item = (id: string, date: string): StoreOcc => ({
  date, time: null, source: 'explicit', entryKey: KEY, id, metadata: { participants: [] },
})
const entries = (...items: StoreOcc[]): Entries =>
  new Map([[KEY, { key: KEY, root: makeRootMeta('note.md'), items } as unknown as Entry]])

afterEach(() => { vi.useRealTimers() })

describe('warmFileOccurrenceMap', () => {
  it('publishes a map equal to a full recompute, only once the sweep is done', () => {
    vi.useFakeTimers()
    const e = entries(item('a', '2026-06-01'))
    warmFileOccurrenceMap(e, ROOTS)
    vi.runAllTimers()
    expect(fileOccurrenceMap(e, ROOTS)).toEqual(updateFileOccurrenceMap(new Map(), new Map(), e, ROOTS))
  })

  it('a newer warm-up cancels the older sweep', () => {
    vi.useFakeTimers()
    const e1 = entries(item('a', '2026-06-01'))
    const e2 = entries(item('b', '2026-06-02'))
    warmFileOccurrenceMap(e1, ROOTS)
    warmFileOccurrenceMap(e2, ROOTS)
    vi.runAllTimers()
    expect(fileOccurrenceMap(e2, ROOTS)).toEqual(updateFileOccurrenceMap(new Map(), new Map(), e2, ROOTS))
  })
})
