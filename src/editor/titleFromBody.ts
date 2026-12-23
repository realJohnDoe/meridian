import { parser, GFM } from '@lezer/markdown'
import { parseWikilinks } from '@/wikilinks'

const MAX_LENGTH = 80
const markdown = parser.configure(GFM)

/** Syntax that is not part of the text a reader sees. A bare `URL` is; one behind a link's label is not. */
const MARKUP = /Mark$|^(TaskMarker|TableDelimiter|HorizontalRule|CodeInfo|LinkTitle)$/

/**
 * The first non-empty line of a description, without its Markdown markers and
 * capped in length — the title of a draft that was left without one. Empty
 * when the description holds no text.
 */
export function titleFromBody(body: string): string {
  let text = body
  for (const { start, end, ref, label } of parseWikilinks(body).reverse()) {
    text = text.slice(0, start) + (label ?? ref) + text.slice(end)
  }

  let plain = ''
  let pos = 0
  markdown.parse(text).iterate({
    enter: ({ name, from, to, node }) => {
      const linkTarget = name === 'URL' && /^(Link|Image)$/.test(node.parent?.name ?? '')
      if (!linkTarget && !MARKUP.test(name)) return
      plain += text.slice(pos, from)
      pos = Math.max(pos, to)
    },
  })
  plain += text.slice(pos)

  const firstLine = (s: string) => s.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).find(l => /[^\p{P}\s]/u.test(l)) ?? ''
  // Text that is all markup, such as "4417." (an empty list item), is still the user's.
  const line = firstLine(plain) || firstLine(text)
  if (line.length <= MAX_LENGTH) return line
  return line.slice(0, MAX_LENGTH).replace(/\s+\S*$/, '').replace(/[\uD800-\uDBFF]$/, '') + '…'
}
