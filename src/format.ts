import { addDays, addWeeks, addMonths, addYears, addHours, addMinutes, getDate, isSameDay, differenceInDays, differenceInMinutes, differenceInCalendarMonths, differenceInCalendarYears } from 'date-fns'
import { parseDateString, parseDateTime, fmtISO, parseDuration, serialiseDuration, formatHHMM } from '@/model'
import type { MeanwhileGroup, Scheduled } from '@/types'

export { addDays, isSameDay as sameDay }

const thisYear = () => new Date().getFullYear()

// Shared formatters for the same reason as model/dateUtils' toHour12: every
// mounted agenda row formats a date, and toLocaleDateString with options
// builds a fresh Intl.DateTimeFormat per call.
const shortFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const shortYearFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export const fmtShort = (d: Date): string => (d.getFullYear() !== thisYear() ? shortYearFmt : shortFmt).format(d)

/** When an archived entry's deletion day (`archivedFate`) comes, as text: the sweep only runs on a sync. */
export const fmtDeletion = (day: Date, today: Date): string =>
  day <= today ? 'Deletes at the next sync' : `Deletes on ${fmtShort(day)}`

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const dayYearFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

/** `fmtShort` with the weekday. */
export const fmtDay = (d: Date): string => (d.getFullYear() !== thisYear() ? dayYearFmt : dayFmt).format(d)

export function fmtTopBarMonth(d: Date, today: Date): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'long' }
  if (d.getFullYear() !== today.getFullYear()) opts.year = 'numeric'
  return d.toLocaleDateString(undefined, opts)
}

/** `start`/`end` are the week's first and last day (inclusive). Never abbreviates further — like fmtTopBarMonth, this is already short enough that PagedTopbar doesn't need a shortLabel fallback. */
export function fmtTopBarWeek(start: Date, end: Date, today: Date): string {
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()
  const monthStr = start.toLocaleDateString(undefined, { month: 'short' })

  if (sameMonth) {
    if (start.getFullYear() === today.getFullYear()) return `${monthStr} ${start.getDate()} – ${end.getDate()}`
    // Rare: the week is in a different year than today but stays within one
    // month — show the year once, on the end, in its usual position rather
    // than formatting a bare day+year (Intl renders that combination oddly).
    const endStr = end.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    return `${monthStr} ${start.getDate()} – ${endStr}`
  }

  const crossesYear = start.getFullYear() !== end.getFullYear()
  const startOpts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
  if (crossesYear || start.getFullYear() !== today.getFullYear()) startOpts.year = 'numeric'
  const endOpts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
  if (crossesYear || end.getFullYear() !== today.getFullYear()) endOpts.year = 'numeric'
  return `${start.toLocaleDateString(undefined, startOpts)} – ${end.toLocaleDateString(undefined, endOpts)}`
}

// ── Duration formatting ───────────────────────────────────────────────────────

function pluralize(n: number, unit: string): string {
  const units: Record<string, [string, string]> = {
    minute: ['minute', 'minutes'],
    hour: ['hour', 'hours'],
    day: ['day', 'days'],
    week: ['week', 'weeks'],
    month: ['month', 'months'],
    year: ['year', 'years'],
  }
  const entry = units[unit]
  if (!entry) return `${n} ${unit}`
  const [singular, plural] = entry
  return `${n} ${n === 1 ? singular : plural}`
}

// addMonths/addYears clamp to the last valid day of the target month (e.g. Jan 31 + 1
// month -> Feb 28). When that clamp happens, the clamped date is already the inclusive
// end of the period, so we must not subtract another day from it.
function inclusiveCalendarEnd(start: Date, exclusiveEnd: Date): Date {
  return getDate(exclusiveEnd) < getDate(start) ? exclusiveEnd : addDays(exclusiveEnd, -1)
}

export function durationToEndDate(startStr: string, duration: string): string {
  const start = parseDateString(startStr) ?? new Date()
  const p = parseDuration(duration)
  if (!p) return fmtISO(addDays(start, 1))
  if (p.unit === 'minutes') return fmtISO(addDays(start, Math.floor(p.n / (24 * 60))))
  if (p.unit === 'hours')   return fmtISO(addDays(start, Math.floor(p.n / 24)))
  if (p.unit === 'days')    return fmtISO(addDays(start, p.n - 1))
  if (p.unit === 'weeks')   return fmtISO(addDays(addWeeks(start, p.n), -1))
  if (p.unit === 'months')  return fmtISO(inclusiveCalendarEnd(start, addMonths(start, p.n)))
  return fmtISO(inclusiveCalendarEnd(start, addYears(start, p.n)))
}

/** Null for a duration that can't be read: there's no end to show. */
export function durationToEndDateTime(startDateStr: string, startTimeStr: string, duration: string): { date: string; time: string } | null {
  const p = parseDuration(duration)
  if (!p) return null
  const start = parseDateTime(startDateStr, startTimeStr) ?? new Date()
  const add = { minutes: addMinutes, hours: addHours, days: addDays, weeks: addWeeks, months: addMonths, years: addYears }[p.unit]
  const end = add(start, p.n)
  return {
    date: fmtISO(end),
    time: `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`,
  }
}

// Tries calendar-unit candidates against durationToEndDate (the inverse this must
// match) rather than dividing the day count, since months/years aren't fixed-length
// and durationToEndDate's inclusiveCalendarEnd clamp (e.g. Jan 31 + 1 month -> Feb 28)
// has no consistent day-count inverse. The clamp's trailing -1 day can shift the
// inclusive end date's calendar month/year back by one relative to `start`, so the
// raw calendar diff is off by 0 or 1 depending on whether the clamp fired — try both.
function tryCalendarUnit(startStr: string, endDateStr: string, n: number, unit: 'years' | 'months'): string | null {
  if (n <= 0) return null
  const candidate = serialiseDuration(n, unit)
  return durationToEndDate(startStr, candidate) === endDateStr ? candidate : null
}

export function endDateToDuration(startStr: string, endDateStr: string): string | null {
  const start = parseDateString(startStr) ?? new Date()
  const end   = parseDateString(endDateStr) ?? new Date()
  const days  = differenceInDays(end, start) + 1  // end date is inclusive
  if (days <= 0) return null

  const years = differenceInCalendarYears(end, start)
  const yearMatch = tryCalendarUnit(startStr, endDateStr, years, 'years') ?? tryCalendarUnit(startStr, endDateStr, years + 1, 'years')
  if (yearMatch) return yearMatch

  const months = differenceInCalendarMonths(end, start)
  const monthMatch = tryCalendarUnit(startStr, endDateStr, months, 'months') ?? tryCalendarUnit(startStr, endDateStr, months + 1, 'months')
  if (monthMatch) return monthMatch

  if (days % 7 === 0) return serialiseDuration(days / 7, 'weeks')
  return serialiseDuration(days, 'days')
}

export function endDateTimeToDuration(startDateStr: string, startTimeStr: string, endDateStr: string, endTimeStr: string): string | null {
  const start = parseDateTime(startDateStr, startTimeStr) ?? new Date()
  const end   = parseDateTime(endDateStr, endTimeStr)     ?? new Date()
  const mins  = differenceInMinutes(end, start)
  if (mins <= 0) return null
  if (mins % (7 * 24 * 60) === 0) { const w = mins / (7*24*60); return pluralize(w, 'week') }
  if (mins % (24 * 60)     === 0) { const d = mins / (24*60);   return pluralize(d, 'day') }
  if (mins % 60            === 0) { const h = mins / 60;         return pluralize(h, 'hour') }
  return pluralize(mins, 'minute')
}

export function fmtEndDate(dateStr: string): string {
  const d = parseDateString(dateStr)
  return d ? d.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric', ...(d.getFullYear() !== thisYear() && { year: 'numeric' }) }) : dateStr
}

export function fmtEndTime(hhmm: string, hour12 = false): string {
  return formatHHMM(hhmm, hour12)
}

/**
 * Always renders the long form ("3 days", never "3d") regardless of how the
 * source vault spelled it — a vault's on-disk convention (short-form is valid
 * hand-authored shorthand, e.g. from an iCal import or a terse edit) is a
 * storage concern only; the UI has exactly one display convention.
 */
export function fmtDuration(duration: string): string {
  const p = parseDuration(duration)
  if (!p) return duration
  const { n, unit } = p
  if (unit === 'minutes' && n >= 60) {
    const h = Math.floor(n / 60), m = n % 60
    const hStr = pluralize(h, 'hour')
    return m > 0 ? `${hStr}, ${pluralize(m, 'minute')}` : hStr
  }
  if (unit === 'hours' && n >= 24) {
    const d = Math.floor(n / 24), h = n % 24
    const dStr = pluralize(d, 'day')
    return h > 0 ? `${dStr}, ${pluralize(h, 'hour')}` : dStr
  }
  return pluralize(n, unit.replace(/s$/, ''))
}

export function fmtDurationCompact(duration: string): string {
  const p = parseDuration(duration)
  if (!p) return duration
  const { n, unit } = p
  if (unit === 'minutes') { if (n < 60) return `${n}m`; const h = Math.floor(n/60), m = n%60; return m ? `${h}h ${m}m` : `${h}h` }
  if (unit === 'hours')   { if (n < 24) return `${n}h`; const d = Math.floor(n/24), h = n%24; return h ? `${d}d ${h}h` : `${d}d` }
  if (unit === 'days')    return `${n}d`
  if (unit === 'weeks')   return `${n}w`
  if (unit === 'months')  return `${n}mo`
  return `${n}y`
}

export function formatDurationChip(duration: string, scheduled: Scheduled, hour12 = false): string {
  const display = fmtDuration(duration)
  if (scheduled.time) {
    const end = durationToEndDateTime(scheduled.date, scheduled.time, duration)
    return end ? `until ${fmtEndTime(end.time, hour12)} (${display})` : display
  }
  const p = parseDuration(duration)
  if (!p || p.unit === 'minutes' || p.unit === 'hours') return display
  return `until ${fmtEndDate(durationToEndDate(scheduled.date, duration))} (${display})`
}

/** Every `meanwhile` group on one line, for a spot without room for a line each. */
export function fmtMeanwhile(groups: MeanwhileGroup[] | undefined): string | undefined {
  return groups?.length ? `Meanwhile ${groups.map(fmtMeanwhileGroup).join(' · ')}` : undefined
}

/** "Mia", "Ben and Mia", "Ben, Kim and Mia". */
export function joinNames(names: string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join('')
}

/** A `meanwhile` group as text: "Sam with Mia", "Football: Sam with Ben and Mia". */
export function fmtMeanwhileGroup({ title, participants: [first = '', ...rest] }: MeanwhileGroup): string {
  const people = rest.length ? `${first} with ${joinNames(rest)}` : first
  // An event without people of its own can be the other side of a `seenAs`.
  return [title, people].filter(Boolean).join(': ')
}
