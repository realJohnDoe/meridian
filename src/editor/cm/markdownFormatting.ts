import { commonmarkLanguage, markdownKeymap, pasteURLAsLink } from '@codemirror/lang-markdown'
import { Autolink, type MarkdownParser } from '@lezer/markdown'
import { syntaxHighlighting, HighlightStyle, syntaxTree, Language, LanguageSupport } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import {
  ViewPlugin,
  Decoration,
  WidgetType,
  type DecorationSet,
  EditorView,
  type ViewUpdate,
  type Command,
  keymap,
} from '@codemirror/view'
import { RangeSetBuilder, EditorSelection, Prec, type EditorState } from '@codemirror/state'
import { indentMore, indentLess } from '@codemirror/commands'
import { focusedCursorLines } from './viewUtils'
import { buildTaskLineMap } from './taskLines'
import { isSafeUrl } from '../urlSafety'

// ── Language ──────────────────────────────────────────────────────

// Enable GFM autolinking so bare URLs / emails become `URL` nodes we can render
// as clickable links (see the URL branch in buildHideDecorations).
//
// Built from lang-markdown's pieces rather than `markdown()`: its default
// `htmlTagLanguage` keeps lang-html (and the JS/CSS grammars) in the bundle.
// Keeps what the app uses of it: list-continuing Enter/Backspace and URL paste.
export const markdownLanguage = new LanguageSupport(
  new Language(commonmarkLanguage.data, (commonmarkLanguage.parser as MarkdownParser).configure([Autolink]), [], 'markdown'),
  [pasteURLAsLink, Prec.high(keymap.of(markdownKeymap))],
)

// ── Highlight style ───────────────────────────────────────────────

// Shared with markdownLinkTheme below: a link widget inside a heading takes
// on the same size/weight as the heading text around it, the way an <a>
// inherits font-size/weight from its <h1>/<h2>/<h3> parent in rendered HTML.
const headingStyle: Record<1 | 2 | 3, { fontWeight: string; fontSize: string }> = {
  1: { fontWeight: '700', fontSize: '1.5em' },
  2: { fontWeight: '700', fontSize: '1.25em' },
  3: { fontWeight: '600', fontSize: '1.1em' },
}

export const markdownHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: t.heading1, ...headingStyle[1] },
    { tag: t.heading2, ...headingStyle[2] },
    { tag: t.heading3, ...headingStyle[3] },
    { tag: t.strong,   fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.monospace, fontFamily: 'monospace' },
  ]),
)

// A Link/URL node is replaced wholesale by LinkWidget (see below), so the tree
// has no text left there for markdownHighlight to tag — it needs its own copy
// of the same sizing, keyed off the modifier class LinkWidget adds.
export const markdownLinkTheme = EditorView.theme({
  '.cm-md-link-h1': headingStyle[1],
  '.cm-md-link-h2': headingStyle[2],
  '.cm-md-link-h3': headingStyle[3],
})

// ── List item indentation theme ───────────────────────────────────
// hanging-indent so wrapped lines align with the text start, not the marker

export const markdownListTheme = EditorView.theme({
  '.cm-ul-item': { paddingLeft: '1.2em', textIndent: '-1.2em' },
  // text-indent is inherited; reset it so the hanging indent on the line
  // doesn't get re-applied inside the inline-block marker box.
  '.cm-ol-marker': { display: 'inline-block', textIndent: '0' },
})

// Width of an ordered-list marker box, sized in `ch` (the font's digit advance)
// per digit plus room for the period and gap. Same digit count → same width, so
// text aligns within a digit group (1–9, 10–99, …) Obsidian-style, while a
// longer number simply pushes its text one column further right.
const olIndent  = (digits: number) => `calc(${digits}ch + 0.45em)`
const olNegIndent = (digits: number) => `calc(-${digits}ch - 0.45em)`
const markDigits = (label: string) => label.replace(/\D/g, '').length

// ── Link widget ───────────────────────────────────────────────────

class LinkWidget extends WidgetType {
  constructor(readonly label: string, readonly url: string, readonly headingLevel?: 1 | 2 | 3) { super() }

  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.textContent = this.label
    span.className = this.headingLevel ? `cm-md-link cm-md-link-h${this.headingLevel}` : 'cm-md-link'
    span.addEventListener('mousedown', e => {
      e.preventDefault()
      if (isSafeUrl(this.url)) window.open(this.url, '_blank', 'noopener,noreferrer')
    })
    return span
  }

  override eq(other: LinkWidget): boolean {
    return other.label === this.label && other.url === this.url && other.headingLevel === this.headingLevel
  }

  override ignoreEvent(): boolean { return false }
}

// Link/URL nodes sit directly under their enclosing ATXHeadingN/SetextHeadingN
// node (headings have no intermediate Paragraph), so one parent check suffices —
// no need to walk further up the tree. Typed structurally off `.name` alone,
// matching the rest of this file's avoidance of a direct @lezer/common import
// (see taskLines.ts).
function enclosingHeadingLevel(parent: { name: string } | null): 1 | 2 | 3 | undefined {
  const m = parent && /^(?:ATX|Setext)Heading([1-3])$/.exec(parent.name)
  return m ? (Number(m[1]) as 1 | 2 | 3) : undefined
}

// ── Insert-link command (Mod-k) ──────────────────────────────────
// Wraps the selection as `[label](url)`. A selection that's already a URL
// becomes the href instead of the label — pasting/typing a bare link and
// hitting Mod-k shouldn't produce `[https://x](https://x)`. Either way the
// caret lands in whichever slot is still empty, ready to type into.

// ── Tab ───────────────────────────────────────────────────────────

const INDENT_NODES = new Set(['ListItem', 'FencedCode', 'CodeBlock'])

function inIndentable(state: EditorState): boolean {
  const tree = syntaxTree(state)
  return state.selection.ranges.some(r => {
    for (let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(r.head, -1); n; n = n.parent) {
      if (INDENT_NODES.has(n.name)) return true
    }
    return false
  })
}

/** Tab / Shift+Tab indent only in a list item or code block; elsewhere they return false so focus moves on. */
export const tabIndent: Command = view => inIndentable(view.state) && indentMore(view)
export const shiftTabOutdent: Command = view => inIndentable(view.state) && indentLess(view)

export const insertMarkdownLink: Command = view => {
  const { state } = view
  const tr = state.changeByRange(range => {
    const selected = state.sliceDoc(range.from, range.to)
    const asUrl = selected !== '' && isSafeUrl(selected)
    const label = asUrl ? '' : selected
    const url   = asUrl ? selected : ''
    const caret = label === '' ? range.from + 1 : range.from + 3 + label.length
    return {
      changes: { from: range.from, to: range.to, insert: `[${label}](${url})` },
      range: EditorSelection.cursor(caret),
    }
  })
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input' }))
  return true
}

// ── Marker widgets ────────────────────────────────────────────────

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.textContent = '•'
    span.setAttribute('aria-hidden', 'true')
    return span
  }
  override eq(): boolean { return true }
  override ignoreEvent(): boolean { return false }
}

class OrderedMarkerWidget extends WidgetType {
  constructor(readonly label: string) { super() }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.textContent = this.label
    span.className = 'cm-ol-marker'
    // Fixed-width box (left-aligned) so the digit glyph's proportional width
    // doesn't shift the text after it; the gap lives inside the box.
    span.style.width = olIndent(markDigits(this.label))
    return span
  }
  override eq(other: OrderedMarkerWidget): boolean { return other.label === this.label }
  override ignoreEvent(): boolean { return false }
}

const bulletDeco = Decoration.replace({ widget: new BulletWidget() })
const hideDeco   = Decoration.replace({})

// ── Plugin 1: list item line decorations (cursor-independent) ─────
// Applies hanging-indent classes to list item lines.

function buildLineDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const doc = view.state.doc

  syntaxTree(view.state).iterate({
    enter(node) {
      if (node.name !== 'ListItem') return
      const lineFrom = doc.lineAt(node.from).from
      if (node.node.parent?.name === 'OrderedList') {
        // Match the line's hanging indent to this item's marker width so
        // wrapped lines align under the text.
        const mark = node.node.getChild('ListMark')
        const digits = mark ? markDigits(doc.sliceString(mark.from, mark.to)) : 1
        builder.add(lineFrom, lineFrom, Decoration.line({
          class: 'cm-ol-item',
          attributes: { style: `padding-left:${olIndent(digits)};text-indent:${olNegIndent(digits)}` },
        }))
      } else {
        builder.add(lineFrom, lineFrom, Decoration.line({ class: 'cm-ul-item' }))
      }
    },
  })

  return builder.finish()
}

export const markdownListDecos = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = buildLineDecorations(view) }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = buildLineDecorations(update.view)
      }
    }
  },
  { decorations: v => v.decorations },
)

// ── Plugin 2: hide / replace syntax marks on non-cursor lines ─────

function buildHideDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const { doc } = view.state
  const cursorLines = focusedCursorLines(view)
  // Shared with taskDecorations — O(1) WeakMap hit if taskDecorations ran first.
  const taskLineMap = buildTaskLineMap(view.state)

  syntaxTree(view.state).iterate({
    enter(node) {
      const line = doc.lineAt(node.from)
      if (cursorLines.has(line.number)) return

      if (node.name === 'URL') {
        // Bare autolink (GFM) — a top-level URL node. URLs inside markdown links
        // are children of Link, which we skip via `return false`, so this only
        // catches standalone URLs / emails. Render them as clickable links.
        const raw  = doc.sliceString(node.from, node.to)
        const href = /^[a-z][-\w+.]*:/i.test(raw) ? raw
          : raw.includes('@') ? `mailto:${raw}`
          : `https://${raw}`
        const level = enclosingHeadingLevel(node.node.parent)
        builder.add(node.from, node.to, Decoration.replace({ widget: new LinkWidget(raw, href, level) }))
        return false
      } else if (node.name === 'Link') {
        // Inline link `[text](url)`: lezer emits LinkMark for each of [ ] ( ),
        // with no LinkLabel node (that's only for reference definitions). The
        // visible label is the text between the first two marks; the URL is the
        // URL child. Only links with a real URL are turned into widgets — a
        // bare `[text]` (shortcut ref, no URL) is left as raw text.
        const urlNode = node.node.getChild('URL')
        if (urlNode) {
          const marks = node.node.getChildren('LinkMark')
          const label = marks.length >= 2
            ? doc.sliceString(marks[0]!.to, marks[1]!.from)  // length >= 2 checked
            : ''
          const url = doc.sliceString(urlNode.from, urlNode.to)
          const level = enclosingHeadingLevel(node.node.parent)
          builder.add(node.from, node.to, Decoration.replace({ widget: new LinkWidget(label || url, url, level) }))
          return false  // skip children — whole node is replaced
        }
        return  // no URL: fall through, leave children to render normally
      } else if (node.name === 'HeaderMark') {
        // Also consume the space that follows the # marks
        const end =
          node.to < line.to && doc.sliceString(node.to, node.to + 1) === ' '
            ? node.to + 1
            : node.to
        builder.add(node.from, end, hideDeco)
      } else if (node.name === 'EmphasisMark' || node.name === 'CodeMark') {
        builder.add(node.from, node.to, hideDeco)
      } else if (node.name === 'ListMark') {
        const label = doc.sliceString(node.from, node.to)
        // Task line → taskDecorations owns the checkbox; drop the bullet here
        // to avoid both showing. Uses the shared map so detection can't diverge.
        const isTask = taskLineMap.has(line.from)
        if (isTask) {
          // Task line → checkbox stands in for the marker; drop the bullet and
          // the space after it so the checkbox sits at the marker position.
          const end =
            node.to < line.to && doc.sliceString(node.to, node.to + 1) === ' '
              ? node.to + 1
              : node.to
          builder.add(node.from, end, hideDeco)
        } else if (label === '-' || label === '*' || label === '+') {
          // Unordered → filled circle
          builder.add(node.from, node.to, bulletDeco)
        } else {
          // Ordered → keep the number but render it in a fixed-width box.
          // Consume the trailing space too so the gap comes solely from the
          // marker's margin (keeps first lines and wrapped lines aligned).
          const end =
            node.to < line.to && doc.sliceString(node.to, node.to + 1) === ' '
              ? node.to + 1
              : node.to
          builder.add(
            node.from,
            end,
            Decoration.replace({ widget: new OrderedMarkerWidget(label) }),
          )
        }
      }
    },
  })

  return builder.finish()
}

export const markdownLivePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = buildHideDecorations(view) }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged ||
          update.focusChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = buildHideDecorations(update.view)
      }
    }
  },
  { decorations: v => v.decorations },
)
