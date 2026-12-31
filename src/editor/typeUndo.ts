import { toast } from 'sonner'
import { holdWhileFocused } from '@/occurrenceActions'
import type { EntryState } from './state'

/**
 * Says what a type change dropped, with Undo. `prev` is the form before the
 * change and `next` the one it asked to save. Returns the toast's id, or undefined when nothing the user set was dropped.
 */
export function offerTypeUndo(
  prev: EntryState,
  next: EntryState,
  /** Losing the date is not worth naming: it was only the default, or stays. */
  ignoreDate: boolean,
  undo: () => void,
): string | number | undefined {
  const droppedDate = !!prev.scheduled && !next.scheduled && !ignoreDate
  const dropped = [
    prev.priority && !next.priority && 'priority',
    prev.done && !next.tracked && 'done state',
    droppedDate && 'date',
    // The rule stays in the file, but nothing repeats without a date.
    droppedDate && prev.repeat && 'repeat',
  ].filter(x => typeof x === 'string')
  if (dropped.length === 0) return undefined
  return offerUndo(`Removed the ${new Intl.ListFormat('en').format(dropped)}`, undo)
}

/** A toast saying what a change dropped, with Undo. Returns its id. */
export function offerUndo(message: string, undo: () => void): string | number | undefined {
  let id: string | number | undefined
  const release = holdWhileFocused(duration => {
    id = toast(message, {
      id,
      duration,
      action: { label: 'Undo', onClick: () => { release(); undo() } },
      onDismiss: () => { release() },
      onAutoClose: () => { release() },
    })
  })
  return id
}
