import { addDays } from 'date-fns'
import { fmtISO } from '@/model'

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// After these the day or time isn't when the entry happens ("every Monday" is a
// repeat, "3pm to 5pm" a span), or, for "next Friday", people disagree on which.
// Tested on the text before a match: Safari 16.0 has no lookbehind.
const BEFORE = 'every|each|next|last|until|till|to|from|since|before|after'
const ORDINAL = '(?:st|nd|rd|th)?'
const NOT_AFTER = new RegExp(String.raw`\b(?:${BEFORE})$|\d${ORDINAL}\s*(?:[ap]m\s*)?[-–]$`, 'i')
// "May" and "March" are words too: a month is only read next to a day number.
const MONTH = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const WORD = `today|tomorrow|${WEEKDAYS.join('|')}`
const YEAR = String.raw`(?:,?\s+(20\d\d))?`
// Not part of a longer word ("Monday's", "3pm-5pm"), nor the start of a span.
const END = String.raw`(?![\p{L}\p{N}'’-]|:\d|\s*(?:–|-|to\b)\s*(?:\d|(?:${MONTH})\b))`

// Groups: a word; month, day, year; day, month, year; count, unit.
const DAY = new RegExp(String.raw`(?:^|\s+)(?:(?:on|by|this)\s+)?(?:(${WORD})|(${MONTH})\s+(\d\d?)${ORDINAL}${YEAR}|(\d\d?)${ORDINAL}\s+(${MONTH})${YEAR}|in\s+(\d{1,3})\s+(day|week)s?)${END}`, 'giu')
// What names a day but isn't read as one: "next Friday", "Jan 5-8", "1/15" (day
// and month order differs between countries), "Feb 30", "in two weeks".
const PHRASE = String.raw`(?:${WORD}|(?:${MONTH})\.?\s+\d\d?${ORDINAL}|\d\d?${ORDINAL}\s+(?:${MONTH})|\d\d?/\d\d?|(?:next|last)\s+(?:week|month|year)|(?:this|next|last)\s+weekend|in\s+(?:\d[\d\s–-]*(?:day|week|month|year)s?|(?:a|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:day|week|month)s?))(?![\p{L}\p{N}'’])`
const UNREAD = new RegExp(String.raw`(?:^|[^\p{L}\p{N}])${PHRASE}`, 'iu')
// The same ending the text, with the words before it and the rest of a span or year.
const UNREAD_END = new RegExp(String.raw`(?:^|[^\p{L}\p{N}])(?:(?:${BEFORE}|on|by|this)\s+)*${PHRASE}(?:\s*(?:–|-|to\b)\s*(?:(?:${MONTH})\.?\s+)?\d\d?${ORDINAL}(?:\s+(?:${MONTH}))?)?(?:/\d{2,4})?${YEAR}\s*$`, 'iu')
const TIME = new RegExp(String.raw`(?:^|\s+)(?:(?:at|by)\s+|@\s*)?(?:(1[0-2]|0?[1-9])(?::([0-5]\d))?\s?([ap])m|([01]?\d|2[0-3]):([0-5]\d))${END}`, 'giu')

/** The last match, as in "Read Monday magazine tomorrow", and the text without it. */
function take(text: string, pattern: RegExp, valid: (m: RegExpMatchArray) => unknown = () => true) {
  const match = [...text.matchAll(pattern)].filter(m => !NOT_AFTER.test(text.slice(0, m.index)) && valid(m)).at(-1)
  return { match, rest: match ? text.slice(0, match.index) + text.slice(match.index + match[0].length) : text }
}

/** Undefined for a day no calendar has. Without a year, it is the next such day. */
function dayOf([, word, month, day, year, day2, month2, year2, count, unit]: RegExpMatchArray, today: Date): string | undefined {
  if (count) return fmtISO(addDays(today, Number(count) * (unit!.toLowerCase() === 'week' ? 7 : 1)))
  const w = word?.toLowerCase()
  if (w === 'today') return fmtISO(today)
  if (w === 'tomorrow') return fmtISO(addDays(today, 1))
  // Always ahead: today's own weekday means the one in a week.
  if (w) return fmtISO(addDays(today, (WEEKDAYS.indexOf(w) - today.getDay() + 6) % 7 + 1))
  const m = MONTHS.indexOf((month ?? month2!).slice(0, 3).toLowerCase())
  const d = Number(day ?? day2)
  const named = year ?? year2
  // Eight years reach the next Feb 29 from anywhere.
  for (let y = Number(named ?? today.getFullYear()), last = named ? y : y + 8; y <= last; y++) {
    const date = new Date(y, m, d)
    if (date.getMonth() === m && (named || fmtISO(date) >= fmtISO(today))) return fmtISO(date)
  }
  return undefined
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
 * clock time, or "today" or "tomorrow", or it ends with the day. Otherwise
 * it is only a suggestion: "Read Monday magazine" is a title.
 *
 * A null `date` is a day that can't be read, next to a clock time or ending the
 * text: the entry gets no date, and the whole text stays its title.
 */
export function typedDate(text: string, today: Date): { title: string; auto: boolean; date?: string | null; time?: string } | null {
  const { match: time, rest } = take(text, TIME)
  const { match: day, rest: left } = take(rest, DAY, m => dayOf(m, today))
  const end = UNREAD_END.exec(rest)
  // Without a time, something must be left besides the day: "next Friday" may be a search.
  const unread = time ? UNREAD.test(rest) : end && /[\p{L}\p{N}]/u.test(rest.slice(0, end.index))
  if (!day && unread) return { title: text.trim(), auto: true, date: null }
  const word = day?.[1]?.toLowerCase()
  const title = left.replace(/^[\s,:]+|[\s,:]+$/g, '')
  if (!title || (!day && !time)) return null
  const auto = !!time || word === 'today' || word === 'tomorrow' || (!!day && day.index + day[0].length === rest.trimEnd().length)
  return { title, auto, date: day && dayOf(day, today), time: time && timeOf(time) }
}
