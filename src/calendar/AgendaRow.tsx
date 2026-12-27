import { memo } from 'react'
import type { Occurrence } from '@/types'
import { OccurrenceCard } from '@/components'
import { occState } from '@/occView'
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

// --done-overlay fades a done card towards what is behind it.
const PLACE_CLS = {
  today:   cn(AGENDA_SHEET_PAD, '[--done-overlay:color-mix(in_oklab,var(--card),transparent_30%)]'),
  day:     cn(AGENDA_SHEET_PAD, AGENDA_DATE_INSET, '[--done-overlay:color-mix(in_oklab,var(--day-sheet),transparent_30%)]'),
  undated: 'px-3.5',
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

  // Mirrors OccurrenceCard's own `dimmed` (isDone || isPast) so this row's
  // outer wrapper — which hosts the elevation shadow OccurrenceCard's own
  // shadow can't show here (see the overflow-hidden comment below) — drops
  // it for done/past items too. Deliberately doesn't chase OccurrenceCard's
  // brief post-click optimistic-done state: the store commit that follows a
  // toggle click lands within the same tick, so the two are indistinguishable
  // in practice.
  const dimmed = !!occ.metadata.done || occState(occ, now) === 'event-past'

  // View-only vaults (an iCal subscription) have no source to write back to —
  // see hooks/useEntryAccess — so the swipe gesture is disabled there. The
  // Tutorial's sandbox vault is deliberately excluded from this: its mode is
  // 'sandbox', not 'view-only', so it keeps the gesture like a normal vault.
  const isViewOnly = useEntryAccess(occ).mode === 'view-only'

  const flashClass = useFlashClass(occ.entryKey)

  return (
    // The space between cards belongs to this row, on the sheet. The card
    // never stretches with it: its box carries the elevation shadow.
    // min-h-14.25 makes room for the date beside a day's only entry.
    <div className={cn(
      PLACE_CLS[place],
      !end ? 'mb-1.5' : place === 'today' ? 'mb-3' : 'mb-2',
      end === 'only' && place === 'day' && 'min-h-14.25',
    )}>
      {/* Two nested boxes: the swipe reveal needs overflow-hidden (clips the
          delete panel to the row's rounded corners and the horizontal slide),
          but that same overflow-hidden clips any box-shadow on the card inside
          it since the card fills this box exactly. So the shadow lives on this
          outer, unclipped box instead, wrapping the actual clip boundary
          (SwipeToDeleteRow owns the inner, clipped one). */}
      <div className={cn('relative rounded-lg', !dimmed && 'shadow-(--shadow-card)', flashClass)} data-occ-key={occ.id}>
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
            // An undated entry has no "while".
            showMeanwhile={place !== 'undated'}
          />
        </SwipeToDeleteRow>
      </div>
    </div>
  )
}

export default memo(AgendaRow)
