import { memo } from 'react'
import { cn } from '@/lib/cn'
import { Button } from '@/components/primitives/button'
import type { Occurrence } from '@/types'
import { DayBadge } from './DayBadge'
import { AGENDA_DAY_GAP, AGENDA_GUTTER_CLASS, AGENDA_ROW_PAD } from './timelineGeometry'
import { showHiddenOcc } from './useCalendarFilter'

interface Props {
  date: Date
  isToday: boolean
  /** What the view filter keeps off this day. */
  hidden: Occurrence[]
}

/**
 * A day forced into the agenda purely as a scroll target (the anchor day, or
 * today under the default anchor — see buildBucket in agendaSections.ts) with
 * nothing to show on it. Same left gutter width as AgendaRow's own badge
 * column, so it lines up with real occurrence rows above and below it.
 */
function AgendaEmptyDayRow({ date, isToday, hidden }: Props) {
  return (
    // mt-3: this row's badge always starts a fresh day (see the doc comment
    // above), so it gets the same day-to-day breathing room AgendaRow's own
    // badged rows do.
    <div className={cn('flex gap-2 mb-1.5 min-h-11 items-center', AGENDA_ROW_PAD, AGENDA_DAY_GAP)}>
      <div className={cn('flex justify-center', AGENDA_GUTTER_CLASS)}>
        <DayBadge date={date} isToday={isToday} />
      </div>
      {/* pl-8.5: OccurrenceCard's pl-2 + size-5 mark + gap-1.5, so the text
          starts where a card's title does. */}
      <span className="pl-8.5 text-sm text-muted-foreground">
        {hidden.length ? 'Hidden by your filter' : 'Nothing scheduled'}
      </span>
      {hidden.length > 0 && (
        <Button variant="outline" size="sm" onClick={() => hidden.forEach(showHiddenOcc)}>Clear</Button>
      )}
    </div>
  )
}

export default memo(AgendaEmptyDayRow)
