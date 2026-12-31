import { parseDateString } from '@/model'
import { fmtShort } from '@/format'
import { getEntries } from '@/storeBridge'
import { commitNext } from '@/storeCommit'
import { isSeries } from '@/types'
import type { Entry } from '@/types'
import { offerUndo } from './typeUndo'
import { revertEntry } from './useUndoHistory'

/**
 * What is left once a save has taken a repeat away, in words: '' when it has no
 * date to name, undefined when no repeat was removed.
 */
export function staysAfterRemoval(before: Entry, after: Entry): string | undefined {
  const was = new Map(before.items.map(i => [i.id, i]))
  // The series turned into a single occurrence, or (at 'future' scope) the new one split off it.
  const kept = after.items.find(i => {
    const old = was.get(i.id)
    return !isSeries(i) && !i.ownerId && (!old || isSeries(old))
  })
  if (!kept) return undefined
  const date = parseDateString(kept.date)
  if (!date) return ''
  return was.has(kept.id) ? `Only ${fmtShort(date)} stays.` : `${fmtShort(date)} and earlier dates stay.`
}

/**
 * Says that the entry no longer repeats, with an Undo that brings back the rule
 * and the changed occurrences, keeping whatever was edited since. Returns the toast's id.
 */
export function offerRepeatUndo(before: Entry, after: Entry, onRestored: () => void): string | number | undefined {
  const stays = staysAfterRemoval(before, after)
  if (stays === undefined) return undefined
  return offerUndo(`No longer repeats. ${stays}`.trim(), () => {
    const now = getEntries().get(after.key)
    if (!now) return // deleted or moved meanwhile
    commitNext({ entries: new Map(getEntries()).set(now.key, revertEntry(now, before, after)) }, [now.key])
    onRestored()
  })
}
