// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { entryKey } from '@/fileIO'
import { readEntryFile } from '../entryFile'
import { recordLocalEdit, cacheGetRecord } from '../cache/files'
import { markInFlight, clearInFlight } from '../inFlight'

describe('readEntryFile', () => {
  it('is null for a file the cache never held', async () => {
    expect(await readEntryFile(entryKey('v1', 'nope'))).toBeNull()
  })

  it('returns the stored text byte for byte, unsynced until it has a backend version', async () => {
    const text = '---\nzeta: 1\ntitle: Odd order\n---\n'
    await recordLocalEdit('v1', 'odd.md', text, 1)
    expect(await readEntryFile(entryKey('v1', 'odd'))).toEqual({ content: text, synced: false })
  })

  it('waits for a write in flight before reading', async () => {
    const key = entryKey('v1', 'late')
    markInFlight(key)
    const read = readEntryFile(key)
    await recordLocalEdit('v1', 'late.md', 'new text', 2)
    clearInFlight(key)
    expect((await read)?.content).toBe('new text')
    expect(await cacheGetRecord('v1', 'late.md')).toBeDefined()
  })
})
