import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import type { Roots, StoreItem } from '@/types'
import {
  rootsField, setRootsEffect,
  vaultIdField, setVaultIdEffect,
  itemsField, setItemsEffect,
  createWikilinkExtension, wikilinkTheme,
} from './cm/wikilinkDecorations'
import { createTaskExtension, taskTheme } from './cm/taskDecorations'
import { markdownLanguage, markdownHighlight, markdownLinkTheme, markdownLivePreview, markdownListDecos, markdownListTheme, insertMarkdownLink, tabIndent, shiftTabOutdent } from './cm/markdownFormatting'
import { emptyPlaceholder, emptyPlaceholderTheme } from './cm/emptyPlaceholder'
import { emptyLineCaret, emptyLineCaretTheme } from './cm/emptyLineCaret'
import WikilinkPopup, { type WlPopupState } from './WikilinkPopup'
import { cn } from '@/lib/cn'

interface Props {
  body:             string
  roots:            Roots
  /** The vault this entry lives in — wikilinks resolve only inside it. */
  vaultId:          string | null
  items:            StoreItem[]
  viewRef:          React.RefObject<EditorView | null>
  onOpenWikilink?:  (ref: string) => void
  onChange?:        (body: string) => void
  /** Renders CodeMirror non-editable — set by EntryViewOnly for a `view-only` vault. */
  readOnly?:        boolean
  /** Keeps room for a long text while empty — for notes, whose body is their main content. */
  tall?:            boolean
}

const editorTheme = EditorView.theme({
  '&': {
    background: 'transparent',
    outline: 'none',
    // 17px: also keeps iOS Safari from zooming on focus, which it does under 16px
    fontSize: '1.0625rem',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.55',
    overflow: 'visible',
  },
  '.cm-content': {
    padding: '0.75rem 0.875rem',
    caretColor: 'var(--ring)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-words',
  },
  '.cm-line': {
    padding: '0',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--ring)',
  },
  '.cm-selectionBackground, ::selection': {
    background: 'color-mix(in oklab, var(--primary), transparent 75%) !important',
  },
  // Rendered markdown link on non-cursor lines
  '.cm-md-link': {
    color: 'var(--primary-text)',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
    textDecorationColor: 'var(--color-current-underline)',
    cursor: 'pointer',
  },
  // Raw wikilink text shown when cursor is on the line
  '.wl': {
    color: 'var(--primary-text)',
    borderBottom: '1px solid var(--event-border)',
    cursor: 'pointer',
  },
  '.wl-broken': {
    color: 'var(--destructive)',
    borderBottom: '1px solid color-mix(in oklab, var(--destructive), transparent 70%)',
  },
})

// A read-only body has nothing to add and nothing to place a cursor into —
// the caret and "Add a description…" prompt both imply otherwise, so
// suppress them rather than let the empty-state extensions built for the
// editable case leak into the read-only one.
const readOnlyTheme = EditorView.theme({
  '.cm-content': {
    cursor: 'default',
  },
  '.cm-cursor': {
    borderLeftColor: 'transparent',
  },
})

export default function EntryBody({ body, roots, vaultId, items, viewRef, onOpenWikilink, onChange, readOnly, tall }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [wlPopup, setWlPopup] = useState<WlPopupState | null>(null)
  const closePopup = () => setWlPopup(null)

  // Mirrors viewRef.current into state so the WikilinkPopup mount condition
  // below can read it during render without accessing the ref directly.
  const [view, setView] = useState<EditorView | null>(null)

  // Both let CM6 call the latest callback without remounting. onOpenRef stays a
  // ref because it is handed to createWikilinkExtension, and an effect event
  // can't be passed on.
  const onOpenRef = useRef<(ref: string) => void>(onOpenWikilink ?? (() => {}))
  useEffect(() => { onOpenRef.current = onOpenWikilink ?? (() => {}) }, [onOpenWikilink])
  const reportChange = useEffectEvent((next: string) => onChange?.(next))

  // Seed values for the CM6 mount effect below. These are only ever read to
  // build the initial EditorState, so capturing them at mount is the intended
  // semantics — useRef ignores its argument after the first render, which
  // states that in code instead of via an exhaustive-deps suppression. The
  // distinction matters beyond style: any react-hooks suppression inside a
  // component makes the React Compiler skip optimizing the whole component
  // ("skipped optimizing this component because one or more React ESLint rules
  // were disabled"), so a one-line suppression silently cost this entire file
  // its memoization.
  const seedRef = useRef({ body, roots, vaultId, items, readOnly })

  // Mount CM6 EditorView once per component lifetime (key= on parent handles remounts)
  useEffect(() => {
    if (!containerRef.current) return
    const { body: seedBody, roots: seedRoots, vaultId: seedVaultId, items: seedItems, readOnly: seedReadOnly } = seedRef.current

    const state = EditorState.create({
      doc: seedBody,
      extensions: [
        markdownLanguage,
        indentUnit.of('  '),
        markdownHighlight,
        markdownLinkTheme,
        markdownListTheme,
        markdownListDecos,
        markdownLivePreview,
        // Wikilink state fields (must be registered before the decoration plugin)
        rootsField.init(() => seedRoots),
        vaultIdField.init(() => seedVaultId),
        itemsField.init(() => seedItems),
        createWikilinkExtension(onOpenRef),
        wikilinkTheme,
        // Wikilink clicks still navigate — only text edits are blocked.
        ...(seedReadOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
        createTaskExtension(),
        taskTheme,
        editorTheme,
        drawSelection(),
        ...(seedReadOnly
          ? [readOnlyTheme]
          : [emptyLineCaret, emptyLineCaretTheme, emptyPlaceholder, emptyPlaceholderTheme('Add a description…')]),
        EditorView.lineWrapping,
        // Markdown body is full of `[[wikilinks]]`, frontmatter-like tokens, and code —
        // iOS Safari's autocorrect mangles these constantly and pops its "Undo" bubble
        // (German: "Widerrufen") after each correction. Disable autocorrect/autocapitalize
        // outright rather than fighting the popup.
        EditorView.contentAttributes.of({ 'aria-label': 'Description', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off', 'aria-description': 'In lists, press Escape, then Tab to leave.' }),
        history(),
        keymap.of([{ key: 'Tab', run: tabIndent }, { key: 'Shift-Tab', run: shiftTabOutdent }, { key: 'Mod-k', run: insertMarkdownLink }, ...defaultKeymap, ...historyKeymap]),
        // Drive the [[…]] autocomplete popup and report body changes
        EditorView.updateListener.of(update => {
          if (update.docChanged) reportChange(update.state.doc.toString().trimEnd())
          if (!update.docChanged && !update.selectionSet) return
          const sel = update.state.selection.main
          if (!sel.empty) { setWlPopup(null); return }
          const before = update.state.doc.sliceString(0, sel.head)
          const m = before.match(/\[\[[^\]\n]*$/)
          if (!m) { setWlPopup(null); return }
          const coords = update.view.coordsAtPos(sel.head)
          if (!coords) { setWlPopup(null); return }
          setWlPopup({ query: m[0].slice(2), from: sel.head - m[0].length, coords })
        }),
      ],
    })

    const view = new EditorView({ state, parent: containerRef.current })
    viewRef.current = view
    setView(view)

    return () => {
      view.destroy()
      viewRef.current = null
      setView(null)
    }
    // viewRef is listed rather than seeded above because the effect writes
    // through it (including in cleanup) — same convention as the setRoots/
    // setItems effects below. It's a ref object from the parent, so it's
    // stable and this stays mount-only in practice.
  }, [viewRef])

  // Keep roots in sync without remounting
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setRootsEffect.of(roots) })
  }, [roots, viewRef])

  // Keep the vault in sync without remounting
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setVaultIdEffect.of(vaultId) })
  }, [vaultId, viewRef])

  // Keep items in sync without remounting
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setItemsEffect.of(items) })
  }, [items, viewRef])

  return (
    <>
      <div
        ref={containerRef}
        className={cn(
          'mt-4.5 text-secondary-foreground border border-input rounded-xl',
          !readOnly && 'focus-within:ring-2 focus-within:ring-ring',
          // A class, not editorTheme: the type can change while the editor stays mounted.
          // `!` because CodeMirror's own min-height is unlayered.
          tall && '[&_.cm-content]:min-h-40!',
        )}
      />
      {wlPopup && view && (
        <WikilinkPopup
          popup={wlPopup}
          roots={roots}
          vaultId={vaultId}
          view={view}
          onClose={closePopup}
        />
      )}
    </>
  )
}
