import { memo } from 'react'
import { cn } from '@/lib/cn'
import { Button } from '@/components/primitives/button'
import type { Occurrence } from '@/types'
import { AGENDA_SHEET_PAD } from './timelineGeometry'
import { showHiddenOcc } from './useCalendarFilter'

interface Props {
  isToday: boolean
  /** What the view filter keeps off this day. */
  hidden: Occurrence[]
}

/**
 * A day forced into the agenda purely as a scroll target (the anchor day, or
 * today under the default anchor — see buildBucket in agendaSections.ts) with
 * nothing to show on it: the line its sheet carries in place of entries.
 */
function AgendaEmptyDayRow({ isToday, hidden }: Props) {
  return (
    <div className={cn(
      'flex min-h-12.5 items-center gap-2', AGENDA_SHEET_PAD,
      isToday ? 'mb-3' : 'mb-2',
    )}>
      <span className="pl-2 text-base text-muted-foreground">
        {hidden.length ? 'Hidden by your filter' : 'Nothing scheduled'}
      </span>
      {hidden.length > 0 && (
        <Button variant="outline" size="sm" onClick={() => hidden.forEach(showHiddenOcc)}>Clear</Button>
      )}
    </div>
  )
}

export default memo(AgendaEmptyDayRow)
