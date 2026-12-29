/** Calendar: shadcn's month grid as a real table, with today ringed instead of filled. */
import type * as React from 'react'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import type { DayPicker } from 'react-day-picker'
import { Calendar as ShadcnCalendar, CalendarDayButton as ShadcnCalendarDayButton } from '../ui/calendar'
import { buttonVariants } from './button'
import { cn } from '@/lib/cn'

type Components = NonNullable<React.ComponentProps<typeof DayPicker>['components']>
type PropsOf<K extends 'Root' | 'Chevron'> = React.ComponentProps<NonNullable<Components[K]>>

// Upstream declares these two inside its render, so each render of the calendar
// would remount the whole grid and lose the focused day.
function CalendarRoot({ rootRef, ...props }: PropsOf<'Root'>) {
  return <div data-slot="calendar" ref={rootRef} {...props} />
}

function CalendarChevron({ orientation, className }: PropsOf<'Chevron'>) {
  const Icon = orientation === 'left' ? ChevronLeftIcon : ChevronRightIcon
  return <Icon className={cn('size-4', className)} />
}

function CalendarDayButton(props: React.ComponentProps<typeof ShadcnCalendarDayButton>) {
  const { today, selected } = props.modifiers
  return (
    <ShadcnCalendarDayButton
      {...props}
      className={cn(
        'shrink font-heading font-semibold transition-colors',
        today && !selected && 'bg-state-selected text-foreground ring-2 ring-ring ring-inset hover:bg-state-selected-hover',
        props.className,
      )}
    />
  )
}

const COMPONENTS: Components = { Root: CalendarRoot, Chevron: CalendarChevron, DayButton: CalendarDayButton }

const NAV_BUTTON = cn(buttonVariants({ variant: 'ghost' }), "size-(--cell-size) p-0 select-none aria-disabled:opacity-50 relative before:absolute before:-inset-1 before:content-['']")

// Each of these replaces upstream's classes for that part.
const CLASS_NAMES = {
  button_previous: NAV_BUTTON,
  button_next: NAV_BUTTON,
  caption_label: 'font-heading text-sm font-semibold select-none',
  month_grid: 'w-full table-fixed border-separate border-spacing-1',
  weekdays: '',
  weekday: 'rounded-md text-[0.8125rem] font-normal text-muted-foreground select-none',
  week: '',
  day: 'group/day relative aspect-square w-full p-0 pt-2 text-center select-none',
  today: '',
}

function Calendar(props: React.ComponentProps<typeof ShadcnCalendar>) {
  return <ShadcnCalendar classNames={CLASS_NAMES} components={COMPONENTS} {...props} />
}

export { Calendar }
