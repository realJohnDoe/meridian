import { memo, useId, useRef, useState } from 'react'
import type { Occurrence } from '@/types'
import { OccurrenceCard } from '@/components'
import { Button } from '@/components/primitives/button'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { PopoverContent } from '@/components/primitives/popover'
import { useStore } from '@/store'
import { useEntryAccess } from '@/hooks'
import { fmtShort } from '@/format'
import { cn } from '@/lib/cn'
import SwipeToDeleteRow from './SwipeToDeleteRow'
import { AGENDA_SHEET_PAD } from './timelineGeometry'

interface Props {
  /** The group's oldest overdue occurrence — see overduePool.ts's OverdueGroup. */
  occ: Occurrence
  /** Every overdue occurrence the group pools; one alone renders no count chip. */
  occs: Occurrence[]
  /** The oldest overdue instant, for the count chip's menu. */
  oldest: Date
  onOpen: (occ: Occurrence) => void
  /** Ticks `occ`, or all of `occs` when given. */
  onToggleDone: (occ: Occurrence, occs?: Occurrence[]) => void
  onSkipAll: (occ: Occurrence, occs: Occurrence[]) => void
  onSwipeDelete: (occ: Occurrence) => (() => void)
}

/** The ×N count, and what can be done about all of them at once; view-only vaults get the count alone. */
function MissedMenu({ count, oldest, onLeave, onMarkDone, onSkip }: {
  count: number; oldest: Date; onLeave: () => void; onMarkDone: (() => void) | undefined; onSkip: () => void
}) {
  const [open, setOpen] = useState(false)
  const headingId = useId()
  const heading = `Missed ${count} times, oldest ${fmtShort(oldest)}`

  const run = (action: () => void) => () => {
    onLeave()
    setOpen(false)
    action()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="pointer-events-auto -m-2 shrink-0 p-2 text-[0.9375rem] leading-[1.375rem] font-bold tabular-nums active:opacity-70"
          title={heading}
          aria-label={heading}
        >
          ×{count}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-1" aria-labelledby={headingId}>
        <div id={headingId} className="px-3 py-2 text-[0.8125rem] font-semibold text-muted-foreground">{heading}</div>
        {onMarkDone && (
          <div className="flex flex-col">
            <Button variant="ghost" className="h-11 justify-start" onClick={run(onMarkDone)}>Mark all done</Button>
            <Button variant="ghost" className="h-11 justify-start" onClick={run(onSkip)}>Skip all missed</Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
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
 *     count says how many there are behind it, and opens the actions on all of
 *     them.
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
function AgendaOverdueGroupRow({ occ, occs, oldest, onOpen, onToggleDone, onSkipAll, onSwipeDelete }: Props) {
  const roots     = useStore(s => s.roots)
  const backlinks = useStore(s => s.backlinks)
  const listedOn  = (backlinks.get(occ.entryKey) ?? []).map(key => roots.get(key)?.title ?? key)

  // See AgendaRow's identical check: view-only vaults have no source to write
  // back to, so the swipe gesture is disabled there.
  const isViewOnly = useEntryAccess(occ).mode === 'view-only'

  // The menu and the row are about to go: from the row's checkbox, a tick from
  // Overdue already knows where focus goes next.
  const rowRef = useRef<HTMLDivElement>(null)
  const focusCheckbox = () => rowRef.current?.querySelector<HTMLElement>('[role="checkbox"]')?.focus()

  return (
    <div className={cn('[--row-bg:var(--background)]', AGENDA_SHEET_PAD)}>
      <div ref={rowRef} className="relative rounded-sm" data-occ-key={occ.id}>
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
            titleSuffix={occs.length > 1 && (
              <MissedMenu
                count={occs.length}
                oldest={oldest}
                onLeave={focusCheckbox}
                onMarkDone={isViewOnly ? undefined : () => onToggleDone(occ, occs)}
                onSkip={() => onSkipAll(occ, occs)}
              />
            )}
          />
        </SwipeToDeleteRow>
      </div>
    </div>
  )
}

export default memo(AgendaOverdueGroupRow)
