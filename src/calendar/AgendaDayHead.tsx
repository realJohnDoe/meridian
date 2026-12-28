import { memo } from 'react'
import { cn } from '@/lib/cn'
import { DAY_HEADING_FORMAT } from './calendarLocale'
import { weekdayClasses } from './weekdayClasses'

interface Props {
  date: Date
  isToday: boolean
}

/**
 * The row that opens a day's sheet, with the day's date as a heading in a
 * leaf-shaped head across the sheet: filled with the weekday colour today,
 * lower and only outlined on other days. The vw caps hold the date inside the
 * head at large text sizes. A head's corners must fit its height, or the
 * browser shrinks them and they no longer match the sheet's (AgendaView).
 * Heights: DAY_HEAD_H and TODAY_HEAD_H in agendaRowHeights.ts.
 */
function AgendaDayHead({ date, isToday }: Props) {
  const { head, number } = weekdayClasses(date)
  const weekday = date.toLocaleDateString(undefined, { weekday: 'short' })

  return (
    <div className={cn('pb-2', isToday ? 'pt-3' : 'pt-2')}>
      <h2
        aria-label={DAY_HEADING_FORMAT.format(date)}
        className={cn(
          'flex items-end px-5 font-heading font-semibold lg:px-6',
          isToday ? cn('h-[min(4.75rem,24vw)] gap-4 pb-3 rounded-t-[min(1.625rem,8.4vw)] rounded-br-[min(2.75rem,14.2vw)]', head)
            : cn('h-[min(3.5rem,18vw)] gap-3 pb-2 rounded-t-[min(1.25rem,6.4vw)] rounded-br-[min(2.25rem,11.6vw)] border-2 border-current', number),
        )}
      >
        <span className={cn(isToday ? 'text-[min(3.75rem,18vw)]' : 'text-[min(2.625rem,13vw)]', 'leading-[.8] tracking-[-.045em] lining-nums')}>{date.getDate()}</span>
        <span className={cn(isToday ? 'text-[min(1.375rem,7vw)]' : 'text-[min(1.25rem,6vw)] text-muted-foreground', 'leading-[1.1]')}>{weekday}</span>
      </h2>
    </div>
  )
}

export default memo(AgendaDayHead)
