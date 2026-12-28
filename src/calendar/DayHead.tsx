import { cn } from '@/lib/cn'
import { weekdayClasses } from './weekdayClasses'

/** The top of a day card in the day and week views: today's is filled with its weekday's colour. */
export function dayHeadClass(date: Date, isToday: boolean) {
  return cn(
    'flex flex-wrap items-baseline gap-x-1.5 overflow-hidden rounded-t-sm px-2 py-1 text-left',
    isToday ? weekdayClasses(date).head : 'bg-day-sheet',
  )
}

/** The date number and weekday inside a day card's head. */
export function DayHeadText({ date, isToday }: { date: Date; isToday: boolean }) {
  return (
    <>
      <span className={cn('font-heading text-2xl leading-7 font-semibold', !isToday && weekdayClasses(date).number)}>
        {date.getDate()}
      </span>
      <span className="text-[0.8125rem] font-medium">{date.toLocaleDateString(undefined, { weekday: 'short' })}</span>
    </>
  )
}
