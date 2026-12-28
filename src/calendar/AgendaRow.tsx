import { memo } from 'react'
import type { Occurrence } from '@/types'
import { OccurrenceCard } from '@/components'
import { cn } from '@/lib/cn'
import { useStore } from '@/store'
import { useEntryAccess } from '@/hooks'
import { AGENDA_DATE_INSET, AGENDA_SHEET_PAD } from './timelineGeometry'
import SwipeToDeleteRow from './SwipeToDeleteRow'
import { useFlashClass } from './viewState'

interface Props {
  occ: Occurrence
  /**
   * Current time, forwarded to OccurrenceCard so occState() can be a pure
   * function of (occ, now) instead of reading the wall clock itself. Passed
   * down from AgendaView, refreshed once a minute for today's section only —
   * omit for sections whose styling can't change from the clock alone (past/
   * future days, overdue tasks).
   */
  now?: Date
  onOpen: (occ: Occurrence) => void
  onToggleDone: (occ: Occurrence) => void
  onSwipeDelete: (occ: Occurrence) => (() => void)
  showDate?: boolean
  /**
   * What the row sits on: today's sheet, another day's (which leaves room for
   * the date at its left), or, in a list without days (unscheduled tasks,
   * notes), the plain background.
   */
  place: 'today' | 'day' | 'undated'
  /** This row closes its day's sheet; `only` when it is also the day's first. */
  end?: 'last' | 'only' | null
}

// --row-bg is what each line sits on: opaque, so the swipe panel stays hidden.
const SHEET_CLS = cn(AGENDA_SHEET_PAD, '[--row-bg:var(--card)]')
const PLACE_CLS = {
  today:   SHEET_CLS,
  day:     cn(AGENDA_SHEET_PAD, AGENDA_DATE_INSET, '[--row-bg:var(--day-sheet)]'),
  undated: SHEET_CLS,
}

// Memoized on purpose: now that `now` is an explicit, compared prop rather
// than an unread cache-buster, the default shallow-compare memo is correct —
// it only re-renders when `occ` or `now` actually changed, which is exactly
// when this row's rendered output could differ. Unrelated sibling changes in
// the same day leave `occ` reference-stable (see expansionCache.ts's overlay
// logic), so this row correctly skips re-rendering for those.
function AgendaRow({ occ, now, onOpen, onToggleDone, onSwipeDelete, showDate, place, end }: Props) {
  const roots     = useStore(s => s.roots)
  const backlinks = useStore(s => s.backlinks)
  const listedOn  = (backlinks.get(occ.entryKey) ?? []).map(key => roots.get(key)?.title ?? key)

  // View-only vaults (an iCal subscription) have no source to write back to —
  // see hooks/useEntryAccess — so the swipe gesture is disabled there. The
  // Tutorial's sandbox vault is deliberately excluded from this: its mode is
  // 'sandbox', not 'view-only', so it keeps the gesture like a normal vault.
  const isViewOnly = useEntryAccess(occ).mode === 'view-only'

  const flashClass = useFlashClass(occ.entryKey)

  return (
    // The space below a day's last line belongs to this row, on the sheet.
    // min-h-14.25 makes room for the date beside a day's only entry.
    <div className={cn(
      PLACE_CLS[place],
      end && (place === 'today' ? 'mb-3' : 'mb-2'),
      end === 'only' && place === 'day' && 'min-h-14.25',
    )}>
      {/* The flash is on this box, outside SwipeToDeleteRow's clip. */}
      <div className={cn('relative rounded-sm', flashClass)} data-occ-key={occ.id}>
        <SwipeToDeleteRow occ={occ} onSwipeDelete={onSwipeDelete} disabled={isViewOnly}>
          <OccurrenceCard
            occ={occ}
            now={now}
            leadingIcon="checkbox"
            onOpen={() => onOpen(occ)}
            onToggleDone={() => onToggleDone(occ)}
            showDate={showDate}
            listedOn={listedOn}
            animate={false}
            showSpanDay
            plain
            // An undated entry has no "while".
            showMeanwhile={place !== 'undated'}
          />
        </SwipeToDeleteRow>
      </div>
    </div>
  )
}

export default memo(AgendaRow)
