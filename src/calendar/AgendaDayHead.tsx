import { memo } from 'react'
import { cn } from '@/lib/cn'
import { DAY_HEADING_FORMAT } from './calendarLocale'
import { weekdayClasses } from './weekdayClasses'

interface Props {
  date: Date
  isToday: boolean
}

/**
 * The row that opens a day's sheet, with the day's date as a heading. Today's
 * is a coloured head across the sheet. Any other day's hangs out of the row's
 * bottom edge, beside the entries, so the row is only the space above them.
 * The vw caps hold it to its column at large text sizes.
 * Heights: DAY_HEAD_H and TODAY_HEAD_H in agendaRowHeights.ts.
 */
function AgendaDayHead({ date, isToday }: Props) {
  const { head, number } = weekdayClasses(date)
  const weekday = date.toLocaleDateString(undefined, { weekday: 'short' })
  const label = DAY_HEADING_FORMAT.format(date)

  if (isToday) return (
    <div className="pt-3 pb-2">
      <h2
        aria-label={label}
        className={cn('flex h-[min(7.375rem,37vw)] items-end gap-4 px-5 pb-4 font-heading font-semibold rounded-t-[1.625rem] rounded-br-[3.75rem] lg:px-6', head)}
      >
        <span className="text-[min(6.375rem,28vw)] leading-[.8] tracking-[-.045em] lining-nums">{date.getDate()}</span>
        <span className="text-[min(1.875rem,10vw)] leading-[1.1]">{weekday}</span>
      </h2>
    </div>
  )

  return (
    <div className="relative h-5">
      <h2 aria-label={label} className="absolute top-full left-2 flex w-12.5 flex-col pt-0.5 lg:left-6">
        <span className="text-[min(0.90625rem,5vw)] leading-4.5 font-medium text-muted-foreground">{weekday}</span>
        <span className={cn('font-heading text-[min(2.3125rem,11vw)] leading-none font-semibold tracking-[-.03em] lining-nums', number)}>{date.getDate()}</span>
      </h2>
    </div>
  )
}

export default memo(AgendaDayHead)
