// The search bar's matcher: whole query words, as case- and accent-insensitive
// word prefixes, over title, tags and body. Deliberately not `rankByQuery`
// (lib/matching.ts): that letter-subsequence matcher is the quick-switcher
// pattern for short known names (ItemsPicker, ListedOnRow), wrong for content.

import { parseSingleWikilink } from '@/wikilinks'

/** `bodyKey`, when given, names the entry's stored object: its body's words are kept until the body changes. */
export interface SearchableEntry { title: string; tags: string[]; body?: string; bodyKey?: object }
export interface SearchHit<T> { entry: T; snippet?: string }

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const wordsOf = (s: string) => fold(s).match(/[\p{L}\p{N}]+/gu) ?? []
const hasPrefix = (words: string[], q: string) => words.some(w => w.startsWith(q))

const bodyWordsCache = new WeakMap<object, { body: string; words: string[] }>()
function bodyWords(e: SearchableEntry, body: string): string[] {
  if (!e.bodyKey) return wordsOf(body)
  const hit = bodyWordsCache.get(e.bodyKey)
  if (hit?.body === body) return hit.words
  const words = wordsOf(body)
  bodyWordsCache.set(e.bodyKey, { body, words })
  return words
}

/** How far a snippet starts before its first match, so the match stays inside a phone's cut-off edge. */
const SNIPPET_LEAD = 24

/** Heading, quote, list and checkbox marks opening a line. */
const LINE_MARKS = /^(?:(?:>|#{1,6}(?=\s|$)|[-*+](?=\s)|\d+[.)](?=\s)|\[[ xX]\](?=\s|$))\s*)+/

/** Code span, wikilink, Markdown link, or emphasis around text (never opening or closing inside a word). */
const INLINE_MARKS = /(`+)(.+?)\1|(\[\[[^\]\n]+\]\])|!?\[((?:[^[\]]|\[[^\]]*\])*)\]\((?:[^()]|\([^()]*\))*\)|(?<![\p{L}\p{N}])(\*\*|__|~~|\*|_)(?=\S)(.*?\S)\5(?![\p{L}\p{N}*_])/gu

/** Inline Markdown as the text it renders to; `linkTitle` names the entry a wikilink points at. */
function plainText(text: string, linkTitle: (ref: string) => string | undefined): string {
  return text.replace(INLINE_MARKS, (all: string, _tick, code?: string, wiki?: string, label?: string, _mark?: string, inner?: string) => {
    if (code !== undefined) return code
    if (wiki === undefined) return plainText(label ?? inner ?? '', linkTitle)
    const link = parseSingleWikilink(wiki)
    return link ? link.label ?? linkTitle(link.ref) ?? link.ref : all
  })
}

/** `line` from the word start nearest `SNIPPET_LEAD` characters before its first matching word, prefixed `…` when cut. */
function leadFrom(line: string, qs: string[]): string {
  const words = [...line.matchAll(/[\p{L}\p{N}]+/gu)]
  const at = words.find(m => qs.some(q => fold(m[0]).startsWith(q)))?.index ?? 0
  if (at <= SNIPPET_LEAD) return line
  const start = words.find(m => m.index >= at - SNIPPET_LEAD)?.index ?? at
  return `…${line.slice(start)}`
}

/** Rank 0 title, 1 tag, 2 body: the best field a query word is found in. */
function fieldRank(q: string, e: SearchableEntry): number {
  if (hasPrefix(wordsOf(e.title), q)) return 0
  if (e.tags.some(t => hasPrefix(wordsOf(t), q))) return 1
  if (e.body && hasPrefix(bodyWords(e, e.body), q)) return 2
  return -1
}

/**
 * Entries where every query word matches, best field first (an entry ranks by
 * its weakest word). Entries that reached a body hit carry the first body line
 * containing a query word as `snippet`, in plain text. Stable within a rank.
 * `linkTitle` resolves a `[[ref]]` in that line to the linked entry's title.
 */
export function searchEntries<T extends SearchableEntry>(
  query: string,
  entries: T[],
  linkTitle: (ref: string, from: T) => string | undefined = () => undefined,
): SearchHit<T>[] {
  const qs = wordsOf(query)
  if (!qs.length) return []
  const hits: { hit: SearchHit<T>; rank: number }[] = []
  for (const entry of entries) {
    let rank = 0
    for (const q of qs) {
      const r = fieldRank(q, entry)
      if (r < 0) { rank = -1; break }
      rank = Math.max(rank, r)
    }
    if (rank < 0) continue
    const line = rank === 2
      ? entry.body?.split('\n').find(l => qs.some(q => hasPrefix(wordsOf(l), q)))?.trim()
      : undefined
    // Cleaned before the cut, so `leadFrom`'s positions refer to the shown text.
    const snippet = line && leadFrom(plainText(line.replace(LINE_MARKS, ''), ref => linkTitle(ref, entry)), qs)
    hits.push({ hit: { entry, snippet }, rank })
  }
  return hits.sort((a, b) => a.rank - b.rank).map(h => h.hit)
}

/** Splits `text` into alternating plain / matching runs (odd indices match) for highlighting. */
export function highlightParts(query: string, text: string): string[] {
  const qs = wordsOf(query)
  const parts: string[] = []
  let at = 0
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (!qs.some(q => fold(m[0]).startsWith(q))) continue
    parts.push(text.slice(at, m.index), m[0])
    at = m.index + m[0].length
  }
  parts.push(text.slice(at))
  return parts
}
