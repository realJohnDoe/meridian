import { cn } from '@/lib/cn'
import { BADGE_CLASS } from './timelineGeometry'

// Shared, like format.ts's: building one per mounted row is slow.
const headingFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

interface Props {
  date: Date
  isToday: boolean
  className?: string
}

/**
 * Weekday abbreviation over a day-of-month badge, highlighted when `date` is
 * today — the corner indicator originally built for DayPane's gutter, now
 * shared with WeekPane and the agenda's per-day rows so "which day is this"
 * reads the same way across every view. A heading, so screen readers can jump
 * from day to day.
 */
export function DayBadge({ date, isToday, className }: Props) {
  return (
    <h2
      aria-label={headingFmt.format(date)}
      className={cn('flex flex-col items-center gap-0.5', className)}
    >
      <span className="text-2xs font-semibold tracking-[.06em] uppercase text-muted-foreground">
        {date.toLocaleDateString(undefined, { weekday: 'short' })}
      </span>
      <span data-today-badge={isToday || undefined} className={cn(
        BADGE_CLASS, 'text-base w-7 h-7',
        // The fixed w-7 h-7 box exists for the today circle to sit in; its
        // vertical centering leaves visible air above a plain (non-today)
        // number that the circle's own visual weight otherwise justifies.
        // Pull the number up to close that gap when there's no circle to
        // fill it.
        isToday ? 'bg-primary text-primary-foreground font-bold' : '-mt-1',
      )}>
        {date.getDate()}
      </span>
    </h2>
  )
}
