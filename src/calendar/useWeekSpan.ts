import { useMediaQuery } from '@/hooks'
import { fmtISO } from '@/model'
import { useCalendarWeekStartsOn } from './calendarLocale'
import { firstWeekStartInMonth, weekStartFor } from './weekRange'
import { weekdayKeptDate } from './viewState'

export interface WeekSpan {
  /** How many days one page of the week view shows, and pages by. */
  dayCount: 3 | 7
  /** What the view calls itself: the sidebar item and the page title. */
  name: '3 days' | 'Week'
  /** First day of the page showing `date`. */
  startFor: (date: Date) => Date
  /** The selected day after paging from `selected` to the page starting at `startKey`. */
  selectedOn: (startKey: string, selected: string) => string
  /** Where browsing to the month starting at `monthStart` lands. */
  landingInMonth: (monthStart: Date) => string
}

/**
 * What one page of the week view covers. A phone is too narrow for seven
 * readable columns, so it shows three days starting at the selected one;
 * from Tailwind's `sm` up it is the calendar week containing the selected day.
 * `/week/$date` carries the selected day either way, so a link works on both.
 */
export function useWeekSpan(): WeekSpan {
  const isPhone = useMediaQuery('(max-width: 639px)') // below Tailwind's `sm`
  const ws = useCalendarWeekStartsOn()
  return isPhone
    ? { dayCount: 3, name: '3 days', startFor: date => date, selectedOn: startKey => startKey, landingInMonth: fmtISO }
    : {
        dayCount: 7,
        name: 'Week',
        startFor: date => weekStartFor(date, ws),
        selectedOn: (startKey, selected) => weekdayKeptDate(startKey, selected, ws),
        landingInMonth: monthStart => fmtISO(firstWeekStartInMonth(monthStart, ws)),
      }
}
