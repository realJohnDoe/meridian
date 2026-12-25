import { describe, it, expect } from 'vitest'
import { highlightParts, searchEntries } from './searchMatch'

describe('searchMatch', () => {
  it('matches word prefixes only', () => {
    const e = { title: 'Groceries', tags: [] }
    expect(searchEntries('groc', [e])).toHaveLength(1)
    expect(searchEntries('ceries', [e])).toHaveLength(0)
  })

  it('snippets the first body line with a query word, only for body matches', () => {
    const e = { title: 'T', tags: [], body: 'one\n  two sam here\nsam again' }
    expect(searchEntries('sam', [e])[0]?.snippet).toBe('two sam here')
    expect(searchEntries('t', [e])[0]?.snippet).toBeUndefined()
  })

  it('keeps a snippet whose match starts within the lead as the whole line', () => {
    const e = { title: 'T', tags: [], body: 'sam at the start' }
    expect(searchEntries('sam', [e])[0]?.snippet).toBe('sam at the start')
  })

  it('starts a snippet a few words before a match past 24 characters, at a word start', () => {
    const e = { title: 'T', tags: [], body: 'Tasks repeat them are ticked done while future ones stay open same day' }
    expect(searchEntries('same', [e])[0]?.snippet).toBe('…future ones stay open same day')
  })

  it('cuts by characters after accented text, and still highlights the match', () => {
    const e = { title: 'T', tags: [], body: 'Café au lait then a long walk to the shop, same as before' }
    const snippet = searchEntries('same', [e])[0]?.snippet
    expect(snippet).toBe('…long walk to the shop, same as before')
    expect(highlightParts('same', snippet ?? '')).toContain('same')
  })

  it('splits text into plain and matching runs', () => {
    expect(highlightParts('sam', 'Lunch with Sam today')).toEqual(['Lunch with ', 'Sam', ' today'])
  })
})
