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

/** The classes of `date`'s weekday colour: today's head, and another day's date number and outline. */
export function weekdayClasses(date: Date) {
  return WEEKDAY_CLASSES[date.getDay()]!
}
