import { useRef, useState } from 'react'
import type { EditorView } from '@codemirror/view'
import { undo as undoBody, undoDepth } from '@codemirror/commands'
import { toast } from 'sonner'
import { sameValue } from '@/model'
import { getEntries, getSnapshot } from '@/storeBridge'
import { commitNext } from '@/storeCommit'
import type { Entry } from '@/types'
import type { EntryKey } from '@/fileIO'
import { describeUndo } from './undoMessage'

const UNDO_TOAST = 'editor-undo'
const say = (msgs: string[]) => { if (msgs.length > 0) toast(msgs.join(', '), { id: UNDO_TOAST }) }

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype

/** `current` with the change from `before` to `after` taken back. What has moved on since stays. */
function revert(current: unknown, before: unknown, after: unknown): unknown {
  if (sameValue(before, after)) return current
  if (sameValue(current, after)) return before
  if (!isRecord(current) || !isRecord(before) || !isRecord(after)) return current
  const keys = new Set([...Object.keys(current), ...Object.keys(before)])
  return Object.fromEntries([...keys]
    .map(k => [k, revert(current[k], before[k], after[k])] as const)
    .filter(([, v]) => v !== undefined))
}

/** The description is left alone: CodeMirror owns it, with an undo history of its own. */
export function revertEntry(current: Entry, before: Entry, after: Entry): Entry {
  const byId = (e: Entry) => Object.fromEntries(e.items.map(i => [i.id, i]))
  const root = revert(current.root, { ...before.root, body: after.root.body }, after.root) as Entry['root']
  const items = Object.values(revert(byId(current), byId(before), byId(after)) as object) as Entry['items']
  return { ...current, root, items }
}

/** Typing in a burst, as CodeMirror groups it. */
const TYPING_GROUP_MS = 500

/**
 * One user action: the files it changed (before and after), a burst of title
 * typing (the title it started from), or a burst of description typing (taken
 * back by CodeMirror's own history, in the view it happened in).
 */
type Files = Array<[before: Entry, after: Entry]>
type Step =
  | { kind: 'files', files: Files }
  | { kind: 'title', before: string }
  | { kind: 'body', view: EditorView }

/**
 * The open editor's undo history. `flush` writes pending typing first, so it
 * is never counted as part of the action being recorded.
 */
export function useUndoHistory(
  flush: () => void,
  onRestored: (keys: EntryKey[]) => void,
  /** Puts a title back through the form. False when the form already shows it. */
  restoreTitle: (title: string) => boolean,
) {
  const stepsRef = useRef<Step[]>([])
  const recordingRef = useRef(false)
  const lastTitleTypedRef = useRef(0)
  /** CodeMirror's undo depth after the last description change, to tell a new group from a joined one or an undo. */
  const bodyDepthRef = useRef<{ view: EditorView | null, depth: number }>({ view: null, depth: 0 })
  const [canUndo, setCanUndo] = useState(false)

  /** Runs `action` as one undo step. A nested call joins the outer step. */
  const record = (action: () => void) => {
    if (recordingRef.current) { action(); return }
    flush()
    const before = getEntries()
    recordingRef.current = true
    // Not try/finally: the React Compiler can't compile it.
    try { action() } catch (e) { recordingRef.current = false; throw e }
    recordingRef.current = false
    // New files are not recorded: undo never deletes an entry.
    const files = [...getEntries().values()].flatMap((after): Files => {
      const was = before.get(after.key)
      return was && was !== after && !sameValue(revertEntry(after, was, after), after) ? [[was, after]] : []
    })
    if (files.length === 0) return
    stepsRef.current.push({ kind: 'files', files })
    setCanUndo(true)
  }

  /** The title is being typed: `before` is what it was. A burst is one step. */
  const typedTitle = (before: string) => {
    const now = Date.now()
    const joins = stepsRef.current.at(-1)?.kind === 'title' && now - lastTitleTypedRef.current < TYPING_GROUP_MS
    lastTitleTypedRef.current = now
    if (joins) return
    stepsRef.current.push({ kind: 'title', before })
    setCanUndo(true)
  }

  /** The description changed in `view`. Only a change CodeMirror starts a new history group for is a step. */
  const typedBody = (view: EditorView) => {
    const seen = bodyDepthRef.current
    const depth = undoDepth(view.state)
    bodyDepthRef.current = { view, depth }
    if (seen.view === view && depth <= seen.depth) return
    if (seen.view !== view && depth === 0) return
    stepsRef.current.push({ kind: 'body', view })
    setCanUndo(true)
  }

  const undo = () => {
    flush()
    const entries = new Map(getSnapshot().entries)
    const keys: EntryKey[] = []
    const msgs: string[] = []
    const roots = new Map([...entries].map(([k, e]) => [k, e.root]))
    lastTitleTypedRef.current = 0
    let done = false
    // A step overtaken elsewhere has nothing left to take back: go on to the one before.
    while (!done) {
      const step = stepsRef.current.pop()
      if (!step) break
      if (step.kind === 'title') { done = restoreTitle(step.before); if (done) say(['Title restored']); continue }
      if (step.kind === 'body') {
        // Ctrl+Z may have used up some of CodeMirror's groups, and a remount empties them all.
        const { view } = step
        const owed = 1 + stepsRef.current.filter(s => s.kind === 'body' && s.view === view).length
        if (!view.dom.isConnected || undoDepth(view.state) < owed) continue
        undoBody(view)
        say(['Description restored'])
        done = true
        continue
      }
      for (const [before, after] of step.files) {
        const current = entries.get(after.key)
        if (!current) continue // deleted or moved since
        const restored = revertEntry(current, before, after)
        if (sameValue(restored, current)) continue
        entries.set(after.key, restored)
        keys.push(after.key)
        msgs.push(...describeUndo(current, restored, roots))
      }
      done = keys.length > 0
    }
    setCanUndo(stepsRef.current.length > 0)
    if (keys.length === 0) return
    commitNext({ entries }, keys)
    say(msgs)
    onRestored(keys)
  }

  return { record, undo, canUndo, typedTitle, typedBody }
}
