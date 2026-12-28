import { useRef, useState } from 'react'
import { sameValue } from '@/model'
import { getEntries, getSnapshot } from '@/storeBridge'
import { commitNext } from '@/storeCommit'
import type { Entry } from '@/types'
import type { EntryKey } from '@/fileIO'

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
function revertEntry(current: Entry, before: Entry, after: Entry): Entry {
  const byId = (e: Entry) => Object.fromEntries(e.items.map(i => [i.id, i]))
  const root = revert(current.root, { ...before.root, body: after.root.body }, after.root) as Entry['root']
  const items = Object.values(revert(byId(current), byId(before), byId(after)) as object) as Entry['items']
  return { ...current, root, items }
}

/** One user action: each file it changed, before and after. */
type Step = Array<[before: Entry, after: Entry]>

/**
 * The open editor's undo history. `flush` writes pending typing first, so it
 * is never counted as part of the action being recorded.
 */
export function useUndoHistory(flush: () => void, onRestored: (keys: EntryKey[]) => void) {
  const stepsRef = useRef<Step[]>([])
  const recordingRef = useRef(false)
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
    const step = [...getEntries().values()].flatMap((after): Step => {
      const was = before.get(after.key)
      return was && was !== after && !sameValue(revertEntry(after, was, after), after) ? [[was, after]] : []
    })
    if (step.length === 0) return
    stepsRef.current.push(step)
    setCanUndo(true)
  }

  const undo = () => {
    flush()
    const entries = new Map(getSnapshot().entries)
    const keys: EntryKey[] = []
    // A step overtaken elsewhere has nothing left to take back: go on to the one before.
    while (keys.length === 0) {
      const step = stepsRef.current.pop()
      if (!step) break
      for (const [before, after] of step) {
        const current = entries.get(after.key)
        if (!current) continue // deleted or moved since
        const restored = revertEntry(current, before, after)
        if (sameValue(restored, current)) continue
        entries.set(after.key, restored)
        keys.push(after.key)
      }
    }
    setCanUndo(stepsRef.current.length > 0)
    if (keys.length === 0) return
    commitNext({ entries }, keys)
    onRestored(keys)
  }

  return { record, undo, canUndo }
}
