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

  const snippetOf = (body: string, query = 'sam') =>
    searchEntries(query, [{ title: 'T', tags: [], body }], ref => ref === 'sam-slug' ? 'Sam Smith' : undefined)[0]?.snippet

  it.each([
    ['## sam heading', 'sam heading'],
    ['> quoted sam', 'quoted sam'],
    ['- sam item', 'sam item'],
    ['12. sam item', 'sam item'],
    ['- [x] sam done', 'sam done'],
    ['> * [ ] sam nested', 'sam nested'],
    ['**sam** __sam__ *sam* _sam_ ~~sam~~ `sam` ***sam***', 'sam sam sam sam sam sam sam'],
    ['**bold _and_ sam**', 'bold and sam'],
    ['see [**sam** notes](https://example.com/a_(b)) now', 'see sam notes now'],
    ['ask [[sam-slug|the boss]] and sam', 'ask the boss and sam'],
    ['ask [[sam-slug]]', 'ask Sam Smith'],
    ['ask [[sam-unknown]]', 'ask sam-unknown'],
    ['sam_case_name is 2*3*4 and `a_*b*`', 'sam_case_name is 2*3*4 and a_*b*'],
  ])('shows %s as plain text', (body, plain) => {
    expect(snippetOf(body)).toBe(plain)
  })

  it('keeps a match that sits only in removed syntax, without a highlight', () => {
    const snippet = snippetOf('ask [[sam-slug|the boss]]')
    expect(snippet).toBe('ask the boss')
    expect(highlightParts('sam', snippet ?? '')).toEqual(['ask the boss'])
  })

  it('cleans a long line before cutting it', () => {
    expect(snippetOf('- **In this list** you find [[a-very-long-slug-before-the-match|links]] and then sam'))
      .toBe('…you find links and then sam')
  })

  it('splits text into plain and matching runs', () => {
    expect(highlightParts('sam', 'Lunch with Sam today')).toEqual(['Lunch with ', 'Sam', ' today'])
  })
})

describe('searchEntries word cache', () => {
  const run = (q: string, e: { title: string; tags: string[]; body: string }, key?: object) =>
    searchEntries(q, [{ ...e, bodyKey: key }]).map(h => h.snippet ?? h.entry.title)

  it('gives the same hits warm as without a key, after each edit', () => {
    const key = {}
    const e = { title: 'Plan', tags: ['work'], body: 'budget review' }
    const qs = ['budget', 'plan', 'work', 'trip', 'beach']
    const same = (x: typeof e) => qs.forEach(q => expect(run(q, x, key)).toEqual(run(q, x)))
    same(e); same(e)
    same({ ...e, title: 'Trip' })
    same({ ...e, tags: ['beach'] })
    same({ ...e, body: 'beach trip' })
  })
})
