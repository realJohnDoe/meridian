import { cn } from '@/lib/cn'

// Written out in full so Tailwind finds them. Indexed by getDay(): Sunday is 0.
const WEEKDAY_CLASSES = [
  { head: 'bg-weekday-sun text-weekday-foreground', number: 'text-weekday-sun-text' },
  { head: 'bg-weekday-mon text-weekday-foreground', number: 'text-weekday-mon-text' },
  { head: 'bg-weekday-tue text-weekday-foreground', number: 'text-weekday-tue-text' },
  { head: 'bg-weekday-wed text-weekday-foreground', number: 'text-weekday-wed-text' },
  { head: 'bg-weekday-thu text-weekday-foreground', number: 'text-weekday-thu-text' },
  { head: 'bg-weekday-fri text-weekday-foreground', number: 'text-weekday-fri-text' },
  { head: 'bg-weekday-sat text-weekday-foreground', number: 'text-weekday-sat-text' },
]

/** The classes of `date`'s weekday colour: today's head, and the date number. */
export function weekdayClasses(date: Date) {
  return WEEKDAY_CLASSES[date.getDay()]!
}

/** The date number in the day and week headers; today's sits in a circle of its weekday colour. */
export function dayNumberClass(date: Date, isToday: boolean) {
  const { head, number } = weekdayClasses(date)
  return cn('w-7 h-7 font-heading text-base font-semibold', isToday ? head : number)
}
