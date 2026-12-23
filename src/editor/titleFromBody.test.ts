import { describe, it, expect } from 'vitest'
import { titleFromBody } from './titleFromBody'

describe('titleFromBody', () => {
  it.each([
    ['gate code is 4417', 'gate code is 4417'],
    ['\n\n  first line  \nsecond line', 'first line'],
    ['## Weekend *plan*', 'Weekend plan'],
    ['- [ ] buy **oat** milk\n- [ ] bread', 'buy oat milk'],
    ['> 1. quoted `code` ~~gone~~', 'quoted code gone'],
    ['see [the docs](https://example.com "Docs") now', 'see the docs now'],
    ['https://example.com/a_b', 'https://example.com/a_b'],
    ['ask [[sam|Sam]] about [[lunch-with-sam]]', 'ask Sam about lunch-with-sam'],
    ['snake_case and 3 * 4 * 5', 'snake_case and 3 * 4 * 5'],
    ['---\n```js\nrun()\n```', 'run()'],
    ['Heading\n===', 'Heading'],
    ['🎉', '🎉'],
  ])('%j → %j', (body, title) => { expect(titleFromBody(body)).toBe(title) })

  it('keeps text that Markdown reads as nothing but markers', () => {
    expect(titleFromBody('4417.')).toBe('4417.')
  })

  it.each(['', '  \n ', '-', '- [ ]', '---', '#', '**'])('is empty for %j, which holds no text', body => {
    expect(titleFromBody(body)).toBe('')
  })

  it('caps a long line at a word boundary', () => {
    const title = titleFromBody('word '.repeat(40))
    expect(title).toBe('word '.repeat(16).trim() + '…')
    expect(titleFromBody('🎉'.repeat(60) + 'x')).toBe('🎉'.repeat(40) + '…')
    expect(titleFromBody('a' + '🎉'.repeat(60))).toBe('a' + '🎉'.repeat(39) + '…')
  })
})
