import { memo } from 'react'
import { toast } from 'sonner'
import type { Occurrence } from '@/types'
import { OccurrenceCard } from '@/components'
import { useStore } from '@/store'
import { useEntryAccess } from '@/hooks'
import { fmtShort } from '@/format'
import { cn } from '@/lib/cn'
import SwipeToDeleteRow from './SwipeToDeleteRow'
import { AGENDA_SHEET_PAD } from './timelineGeometry'

interface Props {
  /** The group's oldest overdue occurrence — see overduePool.ts's OverdueGroup. */
  occ: Occurrence
  /** How many overdue occurrences the group pools; 1 renders no count chip. */
  count: number
  /** The oldest overdue instant, for the count chip's tooltip. */
  oldest: Date
  onOpen: (occ: Occurrence) => void
  onToggleDone: (occ: Occurrence) => void
  onSwipeDelete: (occ: Occurrence) => (() => void)
}

/**
 * One row of the grouped overdue section: a single unfinished series, shown as
 * its oldest outstanding occurrence.
 *
 * Deliberately *not* AgendaRow with a different prop. One behaviour differs in
 * kind rather than degree:
 *
 *   - **It has a count after its title.** A group spans many days; the line's own
 *     date (`showDate`) says which day the representative is from, and the
 *     count says how many there are behind it.
 *
 * Swipe-to-delete deletes the occurrence under the finger, same as the
 * checkbox: it means exactly what it shows (the count drops by one, and the
 * next-oldest becomes the representative), not "delete the whole series" — a
 * group only pools multiple occurrences for a recurring series, and deleting
 * one just excludes that date, same as swiping it away from its own day would.
 * The checkbox is kept alongside it: completing the oldest occurrence of an
 * overdue task is the single most likely thing to want to do from this row.
 * Tapping anywhere else opens that occurrence's entry; the rest of the group
 * is reachable by scrolling back to its own days.
 */
function AgendaOverdueGroupRow({ occ, count, oldest, onOpen, onToggleDone, onSwipeDelete }: Props) {
  const roots     = useStore(s => s.roots)
  const backlinks = useStore(s => s.backlinks)
  const listedOn  = (backlinks.get(occ.entryKey) ?? []).map(key => roots.get(key)?.title ?? key)

  // See AgendaRow's identical check: view-only vaults have no source to write
  // back to, so the swipe gesture is disabled there.
  const isViewOnly = useEntryAccess(occ).mode === 'view-only'

  return (
    <div className={cn('[--row-bg:var(--background)]', AGENDA_SHEET_PAD)}>
      <div className="relative rounded-sm" data-occ-key={occ.id}>
        <SwipeToDeleteRow occ={occ} onSwipeDelete={onSwipeDelete} disabled={isViewOnly}>
          <OccurrenceCard
            occ={occ}
            leadingIcon="checkbox"
            onOpen={() => onOpen(occ)}
            onToggleDone={() => onToggleDone(occ)}
            showDate
            listedOn={listedOn}
            animate={false}
            showMeanwhile
            plain
            titleSuffix={count > 1 && (
              // A button rather than a `title` alone: a hover tooltip never
              // surfaces on a touchscreen (#1129), so a tap shows the same
              // explanation as a toast.
              <button
                type="button"
                className="pointer-events-auto -m-2 shrink-0 p-2 text-[0.9375rem] leading-[1.375rem] font-bold tabular-nums active:opacity-70"
                title={`${count} overdue, oldest ${fmtShort(oldest)}`}
                onClick={() => toast(`Missed ${count} times — oldest ${fmtShort(oldest)}`)}
              >
                ×{count}
              </button>
            )}
          />
        </SwipeToDeleteRow>
      </div>
    </div>
  )
}

export default memo(AgendaOverdueGroupRow)
