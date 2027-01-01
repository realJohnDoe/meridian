import { it, expect } from 'vitest'
import { parseToStoreItems } from '@/model/storeItems'
import { moveEntryKey } from '@/model/storeOps'
import { entryKey } from '@/fileIO'
import { dataOf, rootsOf, serializeKey } from './helpers'

const file = '---\ntitle: Swim lesson\ndate: 2026-04-08\nparticipants:\n  - Ann\nmeanwhile:\n  - title: Kids\n    participants:\n      - Bob\n---\n'

it('a move to another folder keeps the people written in the file', () => {
  const p = parseToStoreItems('swim.md', file, 'home')
  const moved = moveEntryKey(dataOf(p.items, rootsOf(p.root)), entryKey('home', 'swim'), entryKey('work', 'swim'))
  const out = serializeKey(moved, entryKey('work', 'swim'))
  expect(out).toContain('Ann')
  expect(out).toContain('Bob')
})
