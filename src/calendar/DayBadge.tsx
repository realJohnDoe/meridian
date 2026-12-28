import { cn } from '@/lib/cn'
import { DAY_HEADING_FORMAT } from './calendarLocale'
import { BADGE_CLASS } from './timelineGeometry'
import { dayNumberClass } from './weekdayClasses'

interface Props {
  date: Date
  isToday: boolean
  className?: string
}

/**
 * Weekday abbreviation over a day-of-month badge, highlighted when `date` is
 * today, in DayPane's gutter. The agenda has its own, AgendaDayHead. A heading,
 * so screen readers can jump from day to day.
 */
export function DayBadge({ date, isToday, className }: Props) {
  return (
    <h2
      aria-label={DAY_HEADING_FORMAT.format(date)}
      className={cn('flex flex-col items-center gap-0.5', className)}
    >
      <span className="text-2xs font-semibold tracking-[.06em] uppercase text-muted-foreground">
        {date.toLocaleDateString(undefined, { weekday: 'short' })}
      </span>
      {/* The fixed box is for today's circle; without one, pull the number up. */}
      <span className={cn(BADGE_CLASS, dayNumberClass(date, isToday), !isToday && '-mt-1')}>
        {date.getDate()}
      </span>
    </h2>
  )
}
