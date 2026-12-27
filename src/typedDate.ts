import { addDays } from 'date-fns'
import { fmtISO } from '@/model'

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// After these the day or time isn't when the entry happens ("every Monday" is a
// repeat, "3pm to 5pm" a span), or, for "next Friday", people disagree on which.
// Tested on the text before a match: Safari 16.0 has no lookbehind.
const NOT_AFTER = /\b(?:every|each|next|last|until|till|to|from|since|before|after)$|\d\s*(?:[ap]m\s*)?[-–]$/i
// Not part of a longer word ("Monday's", "3pm-5pm"), nor the start of a span.
const END = String.raw`(?![\p{L}\p{N}'’-]|:\d|\s*(?:–|-|to\b)\s*\d)`

const DAY = new RegExp(String.raw`(?:^|\s+)(?:(?:on|by|this)\s+)?(today|tomorrow|${WEEKDAYS.join('|')})${END}`, 'giu')
const TIME = new RegExp(String.raw`(?:^|\s+)(?:(?:at|by)\s+|@\s*)?(?:(1[0-2]|0?[1-9])(?::([0-5]\d))?\s?([ap])m|([01]?\d|2[0-3]):([0-5]\d))${END}`, 'giu')

/** The last match, as in "Read Monday magazine tomorrow", and the text without it. */
function take(text: string, pattern: RegExp) {
  const match = [...text.matchAll(pattern)].filter(m => !NOT_AFTER.test(text.slice(0, m.index))).at(-1)
  return { match, rest: match ? text.slice(0, match.index) + text.slice(match.index + match[0].length) : text }
}

function dayOf(word: string, today: Date): string {
  if (word === 'today') return fmtISO(today)
  if (word === 'tomorrow') return fmtISO(addDays(today, 1))
  // Always ahead: today's own weekday means the one in a week.
  return fmtISO(addDays(today, (WEEKDAYS.indexOf(word) - today.getDay() + 6) % 7 + 1))
}

function timeOf([, hour, minute = '00', half, hour24, minute24]: RegExpMatchArray): string {
  if (!half) return `${hour24!.padStart(2, '0')}:${minute24}`
  return `${String(Number(hour) % 12 + (half.toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0')}:${minute}`
}

/**
 * The day and clock time named in a new entry's text, and the title without
 * them. English only, like the rest of the app. Null when there are none, or
 * when nothing else is left: a search for "Monday" is not a title.
 *
 * `auto` says the text means the date for sure, so Enter applies it: there is a
 * clock time, or "today" or "tomorrow", or it ends with a weekday. Otherwise
 * it is only a suggestion: "Read Monday magazine" is a title.
 */
export function typedDate(text: string, today: Date): { title: string; auto: boolean; date?: string; time?: string } | null {
  const { match: time, rest } = take(text, TIME)
  const { match: day, rest: left } = take(rest, DAY)
  const word = day?.[1]!.toLowerCase()
  const title = left.replace(/^[\s,:]+|[\s,:]+$/g, '')
  if (!title || (!day && !time)) return null
  const auto = !!time || word === 'today' || word === 'tomorrow' || (!!day && day.index + day[0].length === rest.trimEnd().length)
  return { title, auto, date: word && dayOf(word, today), time: time && timeOf(time) }
}
