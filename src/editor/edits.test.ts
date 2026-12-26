import { describe, it, expect } from 'vitest'
import { applyEdits, dropScopedEdits, foldEdits } from './edits'
import { ENTRY_DEFAULT, itemTypeOf } from './state'

describe('applyEdits', () => {
  it('moves the item type with an edited tracked flag', () => {
    const view = { ...ENTRY_DEFAULT, tracked: false, scheduled: { date: '2026-01-01', time: '' } }
    expect(itemTypeOf(view)).toBe('event')
    expect(itemTypeOf(applyEdits(view, { tracked: { value: true, storeWas: false } }))).toBe('task')
  })
})

describe('dropScopedEdits', () => {
  it('does not carry a pending group edit to another scope', () => {
    const edits = foldEdits({}, ENTRY_DEFAULT, { ...ENTRY_DEFAULT, title: 'Judo', meanwhile: [{ participants: ['sam'] }] }, ENTRY_DEFAULT)
    const form = applyEdits(ENTRY_DEFAULT, dropScopedEdits(edits))
    expect(form.meanwhile).toEqual([])
    expect(form.title).toBe('Judo')
  })
})
