/**
 * Meridian expansion pipeline.
 *
 * Public surface:
 *   - Predicates:   hasRepeat, treeHasOccurrences
 *   - Multiday:     multidayDisplayTitle
 *   - Main-app API: expandRange, expandWithMultiday, joinFileMeta, stableOccId
 *   - Per-key seek: firstOccurrenceFrom, OVERDUE_LOOKBACK_DAYS
 *
 * Date helpers live in ./dateUtils; duration helpers in ./duration; the
 * optional `ItemIndex`/`buildItemIndex` that expandRange, expandWithMultiday
 * and firstOccurrenceFrom all accept lives in ./itemIndex.
 */

import {
  isValid,
  addDays, addWeeks, addMonths, addYears, addHours, addMinutes, startOfDay, endOfDay,
  differenceInCalendarDays,
} from 'date-fns'
import type { Repeat, StoreItem, StoreSeries, StoreOcc, OccurrenceMetadata, AppMetadata, Roots, Occurrence, OccurrenceEntry } from '@/types'
import { scalarToString } from './fieldRegistry'
import type { EffectiveNode } from './inheritance'
import { fmtISO, fmtT, parseDateString, parseDateTime } from './dateUtils'
import { parseDurationDays } from './duration'
import { parseInterval } from './repeat'
import { parseEntryKey } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import { buildItemIndex, type ItemIndex } from './itemIndex'

// ─────────────────────────────────────────────────────────────────────────────
// INTERNAL DATE HELPERS  (not exported — no consumers outside this file)
// ─────────────────────────────────────────────────────────────────────────────

function toDate(v: unknown): Date | null {
  if (!v) return null
  if (v instanceof Date) return isValid(v) ? v : null
  const str = scalarToString(v)
  return str === undefined ? null : parseDateString(str)
}

function addInterval(date: Date, intervalStr: string): Date {
  const { n, unit } = parseInterval(intervalStr)
  if (unit === 'days')    return addDays(date, n)
  if (unit === 'weeks')   return addWeeks(date, n)
  if (unit === 'months')  return addMonths(date, n)
  if (unit === 'years')   return addYears(date, n)
  if (unit === 'hours')   return addHours(date, n)
  return addMinutes(date, n)
}

function nodeDateTime(node: { date: string; time: string | null }): Date | null {
  return parseDateTime(node.date, node.time)
}

function jsDateToSpec(jsDate: Date): { date: string | null; time: string | null } {
  if (!isValid(jsDate)) return { date: null, time: null }
  return { date: fmtISO(jsDate), time: fmtT(jsDate) }
}

const ONE_MINUTE_MS = 60_000

/** True when two instants fall within the same minute-tolerance window used for occurrence matching. */
function sameMinute(a: Date | number, b: Date | number): boolean {
  const at = a instanceof Date ? a.getTime() : a
  const bt = b instanceof Date ? b.getTime() : b
  return Math.abs(at - bt) < ONE_MINUTE_MS
}

/** True when two dates fall on the same calendar day (year/month/date), ignoring time. */
function sameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

// ─────────────────────────────────────────────────────────────────────────────
// MULTIDAY HELPERS  (exported — consumed by calendar views)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns the display title for a multiday occurrence on the given view date,
 * e.g. "Mama in Esslingen (Day 3/15)". Returns undefined for non-multiday
 * events so callers can fall back to the original title.
 */
export function multidayDisplayTitle(
  occ: Occurrence,
  viewDate: Date,
): string | undefined {
  const days = parseDurationDays(occ.metadata.duration) ?? 0
  if (days < 2) return undefined
  const startD = parseDateString(occ.date)
  if (!startD) return undefined
  const dayIdx = differenceInCalendarDays(viewDate, startD) + 1
  return `${(occ.seenAs ?? occ.metadata).title} (Day ${dayIdx}/${days})`
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPANSION ENGINE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Typed engine input. Structural fields are what the engine actually reads to
 * drive expansion logic; `metadata` is pass-through and the engine never reads
 * it.
 *
 * Structural fields:
 *   - `date` / `time` — anchor read by nodeDateTime.
 *   - `repeat`        — discriminated-union narrowing.
 *   - `excluded`      — suppresses an occurrence.
 *   - `done`          — load-bearing for after_completion (determines when the
 *                       next occurrence is scheduled); same category as excluded.
 *   - `instances`     — recursive child array.
 *
 * `M` is unconstrained — the engine never reads it, so it imposes no
 * requirements on the metadata shape.
 */
interface ExpandNode<M = Record<string, unknown>> {
  date:       string
  time:       string | null
  repeat?:    Repeat
  excluded?:  boolean
  done?:      boolean
  instances?: ExpandNode<M>[]
  /** Store id of the backing override child (passthrough — the engine only
   *  echoes it back as `overrideId` so callers can map an emitted occurrence to
   *  the exact child it came from, even when several children share a date). */
  id?:        string
  metadata:   M
}

/** One resolved occurrence emitted by the engine, before file-meta join. */
interface ExpandedOcc<M = Record<string, unknown>> {
  date:      string
  time:      string | null
  jsTime:    Date
  source:    'generated' | 'explicit'
  excluded?: boolean
  done?:     boolean
  /** Set when this occurrence was produced by an explicit override child;
   *  carries that child's store id. Undefined for purely generated slots. */
  overrideId?: string
  metadata:  M
}

const WDAYS_MAP: Record<string, number> = { su: 0, mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6 }

/** Resolve a BYMONTHDAY entry (negative counts back from month end, -1 = last) against one month's length. */
function resolveMonthDay(mday: number, daysInMonth: number): number {
  return mday > 0 ? mday : daysInMonth + mday + 1
}

function mergeNode<M>(parent: ExpandNode<M>, child: ExpandNode<M>): ExpandNode<M> {
  return {
    date:      child.date || parent.date,
    time:      child.time ?? parent.time,
    repeat:    child.repeat ?? parent.repeat,
    excluded:  child.excluded ?? parent.excluded,
    done:      child.done ?? parent.done,
    instances: parent.instances,
    metadata:  { ...parent.metadata, ...child.metadata },
  }
}

/**
 * Backstop on how many periods either walk in `generateScheduledDates` will
 * visit. Both walks already have a real stopping condition — a date bound, or
 * the tally reaching `count` — so this is reached only by a rule that can never
 * match (`bymonthday: [-32]` resolves below day 1 in every month) or by a query
 * window far wider than a calendar view asks for.
 *
 * The size is the point. The previous cap was 500 periods, low enough that
 * ordinary rules hit it: a `count: 1000` daily series stopped at 500, because
 * the cap counts *periods* and a daily series yields one occurrence per period
 * (gap K in the iCal/RRULE survey). A cap that a legitimate rule can reach is a
 * silent-truncation bug wearing a guard's clothing. 20k periods is ~55 years of
 * a daily series; sparse rules need the headroom, since they take more periods
 * than they yield occurrences — a Feb-29 yearly anchor lands one year in four,
 * `bymonthday: [31]` seven months in twelve.
 *
 * Cost is bounded independently of this number: the main walk visits only the
 * periods between the query window's edges (everything before `from` is skipped
 * analytically), and the count-resolving walk runs at most once per
 * (rule, anchor) pair thanks to `countBoundCache`.
 */
const PERIOD_WALK_LIMIT = 20_000

/**
 * Memo for resolved `count` bounds, keyed by rule object and then by anchor
 * (one `repeat` can be inherited by children anchored on different dates).
 *
 * Weak on the rule so entries are collected along with the store items that
 * own them. A re-parse produces fresh `repeat` objects and so misses the memo,
 * which costs one walk per series — the same order as the re-parse itself.
 */
const countBoundCache = new WeakMap<object, Map<string, number>>()

function cachedCountBound(
  sched: object,
  anchor: Date,
  anchorTimeStr: string | null,
  resolve: () => Date,
): Date {
  const key = `${anchor.getTime()}|${anchorTimeStr ?? ''}`
  let perAnchor = countBoundCache.get(sched)
  if (!perAnchor) {
    perAnchor = new Map<string, number>()
    countBoundCache.set(sched, perAnchor)
  }
  const hit = perAnchor.get(key)
  if (hit !== undefined) return new Date(hit)
  const bound = resolve()
  perAnchor.set(key, bound.getTime())
  return bound
}

/**
 * Whether a `schedule` repeat's `until` bound falls strictly before `anchor`.
 *
 * `expandNode` normally emits a node's own anchor unconditionally — it is
 * documented elsewhere as "occurrence #1", a series' own start can never be
 * past its own end. That invariant holds for every series built through the
 * editor's "single"/"all" edit scopes, but `applyFuture`'s `future`-scope
 * split (`storeOps.ts`) can violate it: capping the *old* leg at
 * `dayBefore(occDate)` while leaving its anchor `date` field at `occDate`
 * itself is only wrong when `occDate` was the series' own anchor to begin
 * with (e.g. splitting at the very first occurrence, or re-splitting at a
 * boundary a previous split already created) — every other split leaves the
 * old anchor safely before the new cap. Rather than trust every future
 * caller to keep that invariant, `expandNode` checks it directly so a
 * mis-capped series degrades to emitting nothing instead of an extra
 * occurrence on the cap day.
 */
function isPastUntilBound(anchor: Date, end: Extract<Repeat, { type: 'schedule' }>['end']): boolean {
  if (end?.type !== 'until' || !end.date) return false
  const untilDate = toDate(end.date)
  if (!untilDate) return false
  const bound = end.time ? (parseDateTime(fmtISO(untilDate), end.time) ?? endOfDay(untilDate)) : endOfDay(untilDate)
  return anchor > bound
}

/**
 * Lazy, ascending date walk for a `schedule` repeat rule — one `yield` per
 * date passing the same `from`/`to` predicate `generateScheduledDates` used
 * to filter its materialised array with. `generateScheduledDates` is now a
 * one-line `[...iterScheduledDates(...)]` wrapper kept for callers (`expandNode`)
 * that still want the whole window; `firstOccurrenceFrom`'s per-key seek is
 * what pulls from this directly, so it can stop after the first match instead
 * of paying for the rest of the window.
 */
function* iterScheduledDates(
  anchor: Date,
  anchorTimeStr: string | null,
  sched: Extract<Repeat, { type: 'schedule' }>,
  from: Date,
  to: Date,
  /** Yield the anchor itself when the rule produces it — `ruleStartDate`'s question. */
  includeAnchor = false,
): Generator<Date> {
  const { freq, byweekday, bymonthday, bymonth, bysetpos, interval = 1, wkst, end } = sched
  // `end.time` only ever accompanies `end.date` — it names an instant within
  // that day, not a bound on its own.
  const untilDate = end?.type === 'until' && end.date ? toDate(end.date) : null
  const untilTime = end?.type === 'until' ? end.time : undefined

  function withTime(d: Date): Date {
    const r = startOfDay(d)
    if (anchorTimeStr) {
      const tm = anchorTimeStr.match(/^(\d{1,2}):(\d{2})/)
      if (tm) r.setHours(+tm[1]!, +tm[2]!, 0, 0)  // both groups matched
    }
    return r
  }

  /**
   * Where a weekly rule's 7-day windows open — every place a window boundary
   * is ever measured or stepped from (`iterScheduledDates`' own `cursor`,
   * `resolveCountBound`'s, and `periodsBetween`'s skip-ahead) starts here.
   *
   * With no `wkst`, this is `anchor` itself — the deliberate, documented
   * choice from the data-integrity survey (finding #6): windows open on the
   * *anchor's* weekday, not a viewer-local `WKST`, so a file means the same
   * thing on every device. `matchesInPeriod`'s weekly branch then reads each
   * period's own opening weekday back off `periodStart` rather than off
   * `anchor` directly, which is what makes that branch correct for both
   * cases from one formula — see its comment.
   *
   * With an explicit `wkst`, this is RFC 5545's own week start: the most
   * recent (or same) day carrying that weekday, at or before the anchor. A
   * period earlier than the anchor's own is legal here — `periodDates`' own
   * `d > anchor` filter is what excludes an in-window date that falls before
   * the anchor without excluding the rest of that same window, which is
   * exactly how the RFC "skips this period, picks it up next" for a named
   * weekday earlier than the anchor's inside the RFC week (see #1010).
   */
  const weekOrigin: Date = (freq === 'weekly' && wkst)
    ? withTime(addDays(startOfDay(anchor), -(((anchor.getDay() - (WDAYS_MAP[wkst.toLowerCase()] ?? anchor.getDay())) + 7) % 7)))
    : anchor

  // The next period's start: a day, a 7-day window opening on `weekOrigin`'s
  // weekday, a calendar month, or a calendar year.
  //
  // Yearly normalises to January 1 rather than keeping the anchor's month.
  // Before `bymonth` the two were interchangeable — a yearly rule placed its
  // date in the anchor's own month, so the cursor and the date it produced sat
  // in the same month and the walk's bounds could not disagree with the dates.
  // `bymonth` breaks that: a cursor on the anchor's August with `bymonth: [3]`
  // produces a March date *outside* the window the walk thinks it is visiting,
  // and the `to`-side stop below would drop the last one. Which years the rule
  // selects is unchanged either way — `periodsBetween` has always counted them
  // with `getFullYear()`.
  // Renormalised through `withTime` before returning: `setDate`/`setMonth`
  // preserve whatever wall-clock hour the input carried, so a step that lands
  // on a spring-forward gap gets pushed an hour forward by JS's own Date
  // normalisation and — without this — would carry that drifted hour on every
  // later step too, since nothing else ever resets it. `withTime` derives the
  // hour fresh from `anchorTimeStr` off the (unaffected) calendar day each
  // time, so the drift can never survive past the single gap day it was
  // forced on. See the data-integrity survey, finding #3.
  function nextBase(d: Date): Date {
    const n = new Date(d)
    if (freq === 'daily')        n.setDate(n.getDate() + interval)
    else if (freq === 'weekly')  n.setDate(n.getDate() + 7 * interval)
    else if (freq === 'monthly') { n.setDate(1); n.setMonth(n.getMonth() + interval) }
    else                         { n.setMonth(0, 1); n.setFullYear(n.getFullYear() + interval) }
    return withTime(n)
  }

  // Number of `nextBase` steps from `anchor` (or, for weekly, `weekOrigin`)
  // to the period boundary at or immediately before `target`, computed
  // analytically so a query window far from the anchor doesn't require
  // iterating every intermediate period.
  function periodsBetween(target: Date): number {
    if (interval <= 0) return 0
    if (freq === 'daily')   return Math.floor(differenceInCalendarDays(target, anchor) / interval)
    if (freq === 'weekly')  return Math.floor(differenceInCalendarDays(target, weekOrigin) / (7 * interval))
    if (freq === 'monthly') {
      const months = (target.getFullYear() - anchor.getFullYear()) * 12 + (target.getMonth() - anchor.getMonth())
      return Math.floor(months / interval)
    }
    return Math.floor((target.getFullYear() - anchor.getFullYear()) / interval)
  }

  // Applying `nextBase` `steps` times in one shot — same arithmetic, no loop.
  function advanceCursor(d: Date, steps: number): Date {
    const n = new Date(d)
    if (freq === 'daily')        n.setDate(n.getDate() + interval * steps)
    else if (freq === 'weekly')  n.setDate(n.getDate() + 7 * interval * steps)
    else if (freq === 'monthly') { n.setDate(1); n.setMonth(n.getMonth() + interval * steps) }
    else                         { n.setMonth(0, 1); n.setFullYear(n.getFullYear() + interval * steps) }
    return withTime(n)
  }

  /**
   * The months `bymonth` names, 0-indexed — `null` when it names none, which
   * is what every rule already on disk carries.
   *
   * Out-of-range entries are dropped rather than clamped, on the same footing
   * as an unresolvable `bymonthday`: `repeat:` reaches the engine through an
   * unchecked cast, so a rule naming only impossible months matches nothing
   * rather than quietly being read as some other rule.
   */
  const monthSet = bymonth?.length
    ? new Set(bymonth.filter(m => Number.isInteger(m) && m >= 1 && m <= 12).map(m => m - 1))
    : null

  /**
   * The days one calendar month contributes: `bymonthday` if it names any,
   * else `byweekday` + `bysetpos`, else the anchor's own day-of-month.
   *
   * This is the monthly branch's selection, lifted out so the yearly branch is
   * the same choice applied to each month `bymonth` names. That reuse is what
   * fixes `bysetpos` to a *per-month* reading at yearly frequency: `bymonth:
   * [3, 9]` + `byweekday: ['mo']` + `bysetpos: 1` is the first Monday of March
   * *and* of September, not the first among the two months' Mondays together.
   * RFC 5545 spells that reading `BYDAY=1MO` (§3.3.10: an ordinal `BYDAY` under
   * `FREQ=YEARLY;BYMONTH=...` counts within the month), so it is expressible —
   * but its own `BYSETPOS` applies once per period, which for yearly is the
   * whole year. The two therefore part company on a multi-month rule carrying
   * a combined position, and only there; `storage/ical/` states the anchor's
   * month explicitly and declines that one shape rather than mistranslating it.
   */
  function monthCandidates(year: number, month: number): Date[] {
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const out: Date[] = []
    if (bymonthday && bymonthday.length) {
      for (const mday of bymonthday) {
        const resolved = resolveMonthDay(mday, daysInMonth)
        // A day-of-month that doesn't exist in this month (e.g. 31 in April,
        // or -32) is skipped rather than overflowing into another month.
        if (resolved < 1 || resolved > daysInMonth) continue
        out.push(new Date(year, month, resolved))
      }
    } else if (byweekday && byweekday.length && bysetpos !== undefined) {
      const candidates: Date[] = []
      const targetDays = byweekday.map(d => WDAYS_MAP[d.toLowerCase()] ?? 0)
      for (let day = 1; day <= daysInMonth; day++) {
        const d2 = new Date(year, month, day)
        if (targetDays.includes(d2.getDay())) candidates.push(d2)
      }
      const positions = Array.isArray(bysetpos) ? bysetpos : [bysetpos]
      const picked = new Set<number>()
      for (const setpos of positions) {
        const idx = setpos < 0 ? candidates.length + setpos : setpos - 1
        const candidate = candidates[idx]
        if (candidate) picked.add(candidate.getTime())
      }
      for (const t of [...picked].sort((a, b) => a - b)) out.push(new Date(t))
    } else {
      // Nothing names a day, so the month repeats the anchor's own
      // day-of-month; a month too short to hold it is skipped instead of
      // overflowing into the next month's 1st. At yearly frequency this is
      // also what makes a Feb 29 anchor land only in leap years.
      if (anchor.getDate() <= daysInMonth) out.push(new Date(year, month, anchor.getDate()))
    }
    return out
  }

  function matchesInPeriod(periodStart: Date): Date[] {
    const dates: Date[] = []
    if (freq === 'daily') {
      // Per RFC 5545 §3.3.10, BYDAY and BYMONTHDAY are *limits* at DAILY
      // frequency (a daily period is a single day, so they can only narrow
      // it), not expansions the way they are at coarser frequencies.
      const passesWeekday = !byweekday || !byweekday.length
        || byweekday.some(d => WDAYS_MAP[d.toLowerCase()] === periodStart.getDay())
      const passesMonthday = !bymonthday || !bymonthday.length
        || bymonthday.some(mday => {
          const daysInMonth = new Date(periodStart.getFullYear(), periodStart.getMonth() + 1, 0).getDate()
          return resolveMonthDay(mday, daysInMonth) === periodStart.getDate()
        })
      if (passesWeekday && passesMonthday) dates.push(periodStart)
    } else if (freq === 'weekly') {
      // The period is the 7 days starting at `periodStart`, which always
      // falls on the window's own opening weekday (the cursor only ever
      // moves in whole weeks from `weekOrigin`) — the ANCHOR's weekday with
      // no `wkst`, or `wkst` itself when one is set. So each named weekday is
      // 0–6 days forward from there, read back off `periodStart` rather than
      // recomputed from `anchor`/`wkst` directly — one formula for both.
      //
      // With no `byweekday`, the rule repeats the anchor's own weekday every
      // `interval` weeks (RFC 5545's implicit default), which this same
      // formula produces by naming that weekday as the sole target: at
      // `periodStart === weekOrigin + 7*interval*k` the offset from the
      // window's opening weekday back to the anchor's is constant across
      // every period, so it always lands the walk back on the anchor's day.
      //
      // Anchoring the week on the anchor by default — rather than on the
      // viewer's locale — is what makes a `weekly` + `interval >= 2` +
      // `byweekday` rule mean the same thing on every device. `byweekday` was
      // never the ambiguous part: it is already stored as words (`[mo, we,
      // fr]`) and WDAYS_MAP reads them unambiguously. The ambiguity was which
      // 7-day window a date belongs to, and with `interval >= 2` the windows
      // no longer tile, so a Monday-first and a Sunday-first reader bucketed
      // the same file into different fortnights and got disjoint date sets.
      // See the data-integrity survey, finding #6.
      //
      // `interval: 1` is unaffected by construction: with a 7-day step every
      // window contains each weekday exactly once wherever the boundary
      // sits, so the windows tile identically however you draw them — which
      // is also why `wkst` can never change a date at `interval: 1`.
      //
      // An explicit `wkst` (#1010) reproduces RFC 5545 exactly rather than
      // merely being equivalent to it: `weekOrigin` opens the window on
      // `wkst` instead of the anchor's weekday, so a named day earlier in the
      // RFC week than the anchor falls before `anchor` in period 0 — excluded
      // by `periodDates`' own `d > anchor` filter — and is picked up in
      // period 1 instead, exactly as the RFC skips and resumes it.
      const originDow = periodStart.getDay()
      const targets = byweekday && byweekday.length
        ? byweekday.map(d => WDAYS_MAP[d.toLowerCase()] ?? 0)
        : [anchor.getDay()]
      for (const target of targets) {
        const dayCandidate = new Date(periodStart)
        dayCandidate.setDate(periodStart.getDate() + (target - originDow + 7) % 7)
        dates.push(dayCandidate)
      }
    } else if (freq === 'monthly') {
      dates.push(...monthCandidates(periodStart.getFullYear(), periodStart.getMonth()))
    } else {
      // Yearly: `bymonth` expands the year into the months it names, and each
      // of those is filled by the same selection a monthly rule would make.
      // Naming no month means the anchor's own — which, with no day-naming
      // part either, is the anchor's month and day annually: what every yearly
      // rule written before `bymonth` existed already means.
      const year = periodStart.getFullYear()
      for (const month of monthSet ?? [anchor.getMonth()]) dates.push(...monthCandidates(year, month))
    }
    // `bymonth` *expands* at yearly frequency — it chose the months above —
    // and *limits* at every finer one, which is RFC 5545 §3.3.10's own split:
    // a daily, weekly or monthly period already sits inside a single month (a
    // weekly one inside two), so naming months there can only narrow it.
    const limited = freq === 'yearly' || !monthSet ? dates : dates.filter(d => monthSet.has(d.getMonth()))
    return limited.map(withTime)
  }

  /**
   * One period's generated dates: after the anchor, ascending, deduplicated.
   *
   * The dedup matters beyond tidiness. RFC 5545's `BYxxx` parts are *sets*, so
   * a rule naming the same day twice (`bymonthday: [15, 15]`) describes one
   * occurrence, not two. Emitting it twice would also break the equivalence
   * `resolveCountBound` relies on, by making "the first N dates" and "every
   * date up to the Nth" disagree at the boundary.
   */
  function periodDates(periodStart: Date, withAnchor = false): Date[] {
    const byInstant = new Map<number, Date>()
    for (const d of matchesInPeriod(periodStart)) {
      if (d > anchor || (withAnchor && d.getTime() === anchor.getTime())) byInstant.set(d.getTime(), d)
    }
    return [...byInstant.values()].sort((a, b) => a.getTime() - b.getTime())
  }

  /**
   * The instant of the last occurrence of a `count`-bounded series — i.e. the
   * `until` bound that admits exactly the same dates.
   *
   * Walking from the anchor is unavoidable here: `COUNT` is tallied from the
   * anchor, so unlike a date bound it cannot be evaluated locally to a query
   * window. The point of doing it *once*, behind `countBoundCache`, is that
   * every later expansion gets a plain date bound and can use the analytic
   * skip-ahead below.
   */
  function resolveCountBound(remaining: number): Date {
    let cursor = new Date(weekOrigin)
    let last = new Date(anchor)
    let seen = 0
    for (let iter = 0; seen < remaining && iter < PERIOD_WALK_LIMIT; iter++) {
      for (const d of periodDates(cursor)) {
        last = d
        if (++seen >= remaining) break
      }
      const next = nextBase(cursor)
      if (next <= cursor) break  // interval <= 0: the cursor would never advance
      cursor = next
    }
    return last
  }

  // A `count` end is resolved to the date of its last occurrence and from here
  // on enumerated exactly like an `until`-bounded series. The two describe the
  // same set — `COUNT` only ever truncates the tail, so bounding at the Nth
  // occurrence's instant admits precisely the first N dates (`periodDates`
  // rules out a tie at the boundary) — and the resolved bound is a function of
  // (anchor, rule) alone. That is what a `count` series requires: bounding by
  // the query window's `to` instead would make the same series yield different
  // occurrences depending on which page the caller happens to be viewing.
  //
  // `end.date` alone on an `until` is inclusive of the entire day, so
  // occurrences scheduled later that day are still included. `end.time`
  // narrows the bound to that instant — an `UNTIL` that carried a clock time
  // in the source RRULE means exactly that instant, not end-of-day.
  //
  // The anchor itself is occurrence #1 (emitted separately by expandNode), so
  // only `occurrences - 1` further dates are ever generated here.
  const dateBound = untilDate
    ? (untilTime ? parseDateTime(fmtISO(untilDate), untilTime) ?? endOfDay(untilDate) : endOfDay(untilDate))
    : end?.type === 'count'
      ? cachedCountBound(sched, anchor, anchorTimeStr, () => resolveCountBound(Math.max(0, end.occurrences - 1)))
      : to

  let cursor = new Date(weekOrigin)
  // Every period between the anchor (weekOrigin, for weekly) and `from` is
  // equivalent to "not a match" and can be bypassed analytically rather than
  // walked.
  if (from > cursor) {
    const steps = periodsBetween(from)
    if (steps > 0) cursor = advanceCursor(cursor, steps)
  }
  // Walk to whichever end comes first, the series' or the query window's:
  // dates past `to` are dropped by the final filter either way, so continuing
  // to a far-future `until`/resolved-count bound is pure waste. Between this
  // and the skip-ahead above, the periods visited scale with the width of the
  // window the caller asked for, not with the length of the series.
  //
  // PERIOD_WALK_LIMIT is therefore only a backstop against a rule that would
  // otherwise run away — a cap low enough to bite a legitimate query is a
  // silent-truncation bug rather than a guard, which is exactly how the old
  // 500-period cap produced gap K.
  const walkBound = dateBound < to ? dateBound : to
  let iter = 0
  while (cursor <= walkBound && iter++ < PERIOD_WALK_LIMIT) {
    for (const d of periodDates(cursor, includeAnchor)) {
      if (d <= dateBound && d >= from && d <= to) yield d
    }
    const next = nextBase(cursor)
    if (next <= cursor) break  // interval <= 0: the cursor would never advance
    cursor = next
  }
}

/** Materialised form of `iterScheduledDates`, for callers (`expandNode`) that want the whole window. */
function generateScheduledDates(
  anchor: Date,
  anchorTimeStr: string | null,
  sched: Extract<Repeat, { type: 'schedule' }>,
  from: Date,
  to: Date,
): Date[] {
  return [...iterScheduledDates(anchor, anchorTimeStr, sched, from, to)]
}

/**
 * The first date on or after `date` that `repeat`'s rule itself produces — where
 * a series meant to start on `date` has to be anchored.
 *
 * The anchor is always an occurrence (RFC 5545 counts DTSTART as the first one
 * whether or not the rule produces it), so a series saved on a Wednesday with a
 * Friday rule shows that Wednesday too. The RFC says the two SHOULD agree; this
 * is how a save makes them. `date` comes back unchanged for `after_completion`,
 * which has no rule, and for a rule that produces nothing after it.
 */
/**
 * Whether a series anchored at `date`/`time` has an occurrence on `day`: its
 * anchor, or a date its rule produces. Always true for `after_completion`, whose
 * stored instances are its completion history rather than changes to a slot.
 */
export function seriesHasDay(date: string, time: string | null, repeat: Repeat, day: string): boolean {
  if (repeat.type !== 'schedule' || day === date) return true
  const anchor = toDate(date)
  const d = toDate(day)
  if (!anchor || !d) return false
  return !iterScheduledDates(anchor, time, repeat, startOfDay(d), endOfDay(d)).next().done
}

export function ruleStartDate(date: string, time: string | null, repeat: Repeat): string {
  const anchor = toDate(date)
  if (repeat.type !== 'schedule' || !anchor) return date
  const first = iterScheduledDates(anchor, time, repeat, anchor, addYears(anchor, 10), true).next()
  return first.done ? date : (jsDateToSpec(first.value).date ?? date)
}

/** One override child, indexed for `findOverridesAt`'s coincidence test. */
interface InstanceOverride<M> {
  ms:        number
  hasTime:   boolean
  matchDate: Date | null
  child:     ExpandNode<M>
  eff:       ExpandNode<M>
}

/**
 * Index a node's override children for `findOverridesAt`/`emitSlotOccs`.
 * A child with neither its own time nor date (relying entirely on the
 * parent's anchor) is dropped — nothing distinguishes it from the anchor
 * slot it inherits, so it has no instant of its own to be found by.
 */
function buildInstanceOverrides<M>(node: ExpandNode<M>): InstanceOverride<M>[] {
  return (node.instances ?? []).map(child => {
    const t = nodeDateTime(child)
    if (!t && !child.date) return null
    const hasTime = !!child.time
    const matchDate = child.date ? parseDateString(child.date) : t
    return {
      ms: t ? t.getTime() : matchDate ? matchDate.getTime() : 0,
      hasTime,
      matchDate,
      child,
      eff: mergeNode(node, child),
    }
  }).filter((o): o is NonNullable<typeof o> => o !== null)
}

/**
 * All override children that land on `jsDate`. Returns every match — not just
 * the first — so multiple explicit instances on the same day each surface as
 * their own occurrence instead of one silently shadowing the others.
 */
function findOverridesAt<M>(overrides: InstanceOverride<M>[], jsDate: Date): InstanceOverride<M>[] {
  return overrides.filter(o => {
    if (!o.hasTime) {
      const od = o.matchDate
      return !!od && sameCalendarDay(od, jsDate)
    }
    return sameMinute(o.ms, jsDate)
  })
}

function makeOcc<M>(node: ExpandNode<M>, eff: ExpandNode<M>, jsDate: Date, instOverride: InstanceOverride<M> | null, source: 'generated' | 'explicit'): ExpandedOcc<M> | null {
  if (eff.excluded) return null
  const occTimeStr = eff.time ?? node.time
  const occDate = (instOverride?.child.date && instOverride.child.date !== node.date)
    ? instOverride.child.date
    : (jsDateToSpec(jsDate).date ?? '')
  // '' is an override's explicit "no time": it sits at midnight, like any date-only occurrence.
  const jsTime = occTimeStr === '' ? startOfDay(jsDate) : jsDate
  return { date: occDate, time: occTimeStr, jsTime, source, done: eff.done, overrideId: instOverride?.child.id, metadata: eff.metadata }
}

/**
 * Emit either the plain slot (no override) or one occurrence per override
 * child sitting on `jsDate`. Shared by `expandNode` (anchor + every generated
 * date) and `iterSeriesSlots`'s lazy per-key walk, so a slot resolves the same
 * way regardless of which one reached it.
 */
function emitSlotOccs<M>(node: ExpandNode<M>, overrides: InstanceOverride<M>[], jsDate: Date, source: 'generated' | 'explicit'): ExpandedOcc<M>[] {
  const ovs = findOverridesAt(overrides, jsDate)
  if (ovs.length === 0) {
    const occ = makeOcc(node, node, jsDate, null, source)
    return occ ? [occ] : []
  }
  const out: ExpandedOcc<M>[] = []
  for (const ov of ovs) {
    const occ = makeOcc(node, ov.eff, jsDate, ov, source)
    if (occ) out.push(occ)
  }
  return out
}

function expandNode<M>(
  node: ExpandNode<M>,
  from: Date,
  to: Date,
): ExpandedOcc<M>[] {
  const occurrences: ExpandedOcc<M>[] = []
  const anchor = nodeDateTime(node)
  if (!anchor) return occurrences

  const instanceOverrides = buildInstanceOverrides(node)
  const emitSlot = (jsDate: Date, source: 'generated' | 'explicit') => {
    occurrences.push(...emitSlotOccs(node, instanceOverrides, jsDate, source))
  }

  if (node.repeat?.type !== 'after_completion') {
    const endedBeforeAnchor = node.repeat?.type === 'schedule' && isPastUntilBound(anchor, node.repeat.end)
    if (!endedBeforeAnchor && anchor >= from && anchor <= to) {
      emitSlot(anchor, node.repeat ? 'generated' : 'explicit')
    }
  }

  if (!node.repeat) return occurrences

  const repeat = node.repeat

  if (repeat.type === 'schedule') {
    const generated = generateScheduledDates(anchor, node.time, repeat, from, to)
    const generatedMs = new Set(generated.map(d => d.getTime()))
    generatedMs.add(anchor.getTime())

    for (const genDate of generated) {
      emitSlot(genDate, 'generated')
    }

    for (const inst of node.instances ?? []) {
      if (inst.excluded) continue
      const t = nodeDateTime(inst)
      if (!t) continue
      let isGenerated = false
      if (!inst.time) {
        isGenerated = [...generatedMs].some(ms => sameCalendarDay(new Date(ms), t))
      } else {
        isGenerated = [...generatedMs].some(ms => sameMinute(ms, t))
      }
      if (!isGenerated && t >= from && t <= to) {
        const eff = mergeNode(node, inst)
        if (!eff.excluded) {
          occurrences.push({
            date: inst.date || (jsDateToSpec(t).date ?? ''),
            time: eff.time,
            jsTime: t,
            source: 'explicit',
            overrideId: inst.id,
            metadata: eff.metadata,
          })
        }
      }
    }
  } else {
    const allTimes: Array<{ jsTime: Date; timed: boolean; time: string | null; done?: boolean; overrideId?: string; metadata: M }> = []
    const anchorInst = (node.instances ?? []).find(i => {
      const t = nodeDateTime(i) || parseDateString(i.date)
      return t && sameMinute(t, anchor)
    })
    if (!anchorInst?.excluded) {
      allTimes.push({
        jsTime:     anchor,
        timed:      !!node.time,
        time:       node.time,
        done:       anchorInst?.done ?? node.done,
        overrideId: anchorInst?.id,
        metadata:   anchorInst ? { ...node.metadata, ...anchorInst.metadata } : node.metadata,
      })
    }
    for (const inst of node.instances ?? []) {
      const t = nodeDateTime(inst) || parseDateString(inst.date)
      if (!t || inst.excluded) continue
      if (sameMinute(t, anchor)) continue
      allTimes.push({ jsTime: t, timed: !!inst.time, time: inst.time ?? node.time, done: inst.done ?? node.done, overrideId: inst.id, metadata: { ...node.metadata, ...inst.metadata } })
    }
    allTimes.sort((a, b) => a.jsTime.getTime() - b.jsTime.getTime())

    // The slot the completion rule projects next, computed *before* emitting so an
    // instance already sitting on it is reported as 'generated' — the same way the
    // schedule branch reports an override that lands on a generated date. That
    // source is what tells applySingle to suppress the slot when the occurrence is
    // moved off it; calling such an instance 'explicit' leaves the slot free and it
    // re-appears alongside the moved occurrence on the next expansion. The
    // anchor is a projected slot for the same reason: the series root emits it
    // whether or not anything is stored there, so moving the first occurrence of
    // a fresh series has to suppress it too.
    const lastDone = [...allTimes].reverse().find(e => e.done === true)
    const nextJsTime = lastDone
      ? addInterval(lastDone.jsTime, repeat.interval || '1 day')
      : null

    /** Date-only records match the whole day, timed ones the minute — cf. findOverridesAt. */
    function onNextSlot(t: Date, timed: boolean): boolean {
      if (!nextJsTime) return false
      return timed ? sameMinute(t, nextJsTime) : sameCalendarDay(t, nextJsTime)
    }

    for (const entry of allTimes) {
      if (entry.jsTime >= from && entry.jsTime <= to) {
        // Only the date comes from the resolved instant; the clock time comes
        // from what was authored (entry.time), not from re-deriving it off a
        // `Date` that DST may have silently pushed an hour forward. See the
        // data-integrity survey, finding #3.
        const spec = jsDateToSpec(entry.jsTime)
        occurrences.push({
          date:       spec.date ?? '',
          time:       entry.time ?? spec.time,
          jsTime:     entry.jsTime,
          source:     entry.jsTime === anchor || onNextSlot(entry.jsTime, entry.timed) ? 'generated' : 'explicit',
          done:       entry.done,
          overrideId: entry.overrideId,
          metadata:   entry.metadata,
        })
      }
    }
    if (nextJsTime) {
      const alreadyExists = allTimes.some(e => onNextSlot(e.jsTime, e.timed))
      const isExcluded = (node.instances ?? []).some(inst => {
        if (!inst.excluded) return false
        const t = nodeDateTime(inst) || parseDateString(inst.date)
        return t !== null && onNextSlot(t, !!inst.time)
      })
      if (!alreadyExists && !isExcluded && nextJsTime >= from && nextJsTime <= to) {
        const spec = jsDateToSpec(nextJsTime)
        occurrences.push({
          date:     spec.date ?? '',
          time:     node.time ?? spec.time,
          jsTime:   nextJsTime,
          source:   'generated',
          done:     false,
          metadata: node.metadata,
        })
      }
    }
  }

  for (const child of node.instances ?? []) {
    if (child.repeat) {
      const effChild = mergeNode(node, child)
      occurrences.push(...expandNode({ ...effChild, instances: [] }, from, to))
    }
  }

  return occurrences
}

// ─────────────────────────────────────────────────────────────────────────────
// EFFECTIVENODE PREDICATES
// ─────────────────────────────────────────────────────────────────────────────

export function hasRepeat(node: EffectiveNode): boolean {
  return node.fields.repeat !== undefined && node.fields.repeat !== null
}

export function treeHasOccurrences(node: EffectiveNode): boolean {
  if (hasRepeat(node) || node.fields.date !== undefined) return true
  return node.instances.some(treeHasOccurrences)
}

// ─────────────────────────────────────────────────────────────────────────────
// STABLE ID
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Deterministic id for a series-generated occurrence (no backing store row).
 * A pure function of its logical key (ownerId|date|time) rather than a
 * memoised random UUID: the same key always yields the same id, so occ.id
 * stays stable across re-expansions AND across store commits — required for
 * it to double as a React row key (AgendaRow) that survives a done-toggle
 * without unmounting.
 */
export function stableOccId(key: string): string {
  return `occ:${key}`
}

/** The id expansion gives the occurrence a series generates at `date`/`time`. */
export function generatedOccId(seriesId: string, date: string, time: string | null): string {
  return stableOccId(`${seriesId}|${date}|${time ?? ''}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPANDRANGE  (main-app entry point — takes StoreItem[])
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Merge file-level root fields (title/tags/items/body) with occurrence metadata.
 *
 * The file's unknown-key bag is dropped rather than merged: an occurrence with
 * no extras of its own would otherwise inherit the file's, and the edit path
 * would write them back as occurrence-level keys — emitting them twice.
 * AppMetadata.extra is always the occurrence bag (see the type's Omit).
 */
export function joinFileMeta(entryKey: EntryKey, meta: OccurrenceMetadata, roots: Roots): AppMetadata {
  // The fallback derives `vaultId`/`fileSlug` from the key rather than leaving
  // them blank: a root can legitimately be missing (an item whose file failed to
  // parse, a debug-view synthetic), and an occurrence with no vault would route
  // and resolve links against the wrong one instead of simply having no title.
  // `extra` and `sources` are both dropped rather than spread: an occurrence
  // carrying none of its own would otherwise inherit the FILE's, and the edit
  // path would write them back as occurrence-level keys. `AppMetadata` Omits
  // both from its file half to say so in the types; this is that Omit at
  // runtime, and the two have to move together.
  const { extra: _fileExtra, sources: _fileSources, ...file } =
    roots.get(entryKey) ?? { title: '', tags: [], items: [], ...parseEntryKey(entryKey) }
  return { ...file, ...meta }
}

function dedupeAndSort(occs: OccurrenceEntry<AppMetadata>[]): OccurrenceEntry<AppMetadata>[] {
  const seen = new Set<string>()
  return occs
    .filter(o => {
      if (!o.metadata.jsTime) return false
      // Keyed by (id, covered day) rather than id alone: a multiday standalone's
      // virtual occurrences (one per covered day, see expandWithMultiday) share
      // the source item's id but must all survive dedup.
      const key = `${o.id}|${o.metadata.jsTime.getTime()}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => (a.metadata.jsTime?.getTime() ?? 0) - (b.metadata.jsTime?.getTime() ?? 0))
}

/**
 * Expand StoreItem[] in the date range [from, to].
 * Series items are expanded via their repeat rule; standalone OccurrenceEntry
 * items are emitted directly if they fall in range.
 * Each output occurrence carries ownerId = series.id so the editor can detect
 * recurring items and look up the parent series.
 * File-level fields (title/tags/topics/body) are joined from `roots`.
 *
 * `index` is an optional pre-built `ItemIndex` (see `model/itemIndex.ts`),
 * for callers that already have one — typically because they're calling this
 * (or `expandWithMultiday`) more than once against the same `items`. Omit it
 * and one is built internally, exactly as before.
 *
 * **Cost scales with occurrences produced, not with files.** At 30 000 files
 * (`testVaultGen`, measured 2026-08-28), the flat shape (no recurrence, ~23 k
 * occurrences in the agenda window) expanded in 72 ms; the default mix (15%
 * weekly series, ~836 k occurrences) took 7.1 s, for the same file count and
 * bytes. So budget a range by what it emits: one `weekly / [mo,we,fr]` series
 * is ~195 occurrences over the agenda's −365/+90 days and a daily one ~455, and
 * 50 daily habits outweigh 20 000 one-shot notes. The same holds for memory: an
 * expanded occurrence is ~320 bytes of live heap, so the tab's JS heap — not
 * IndexedDB, which held those 30 000 files in 42 MB — is what runs out first.
 */
export function expandRange(
  items: StoreItem[],
  roots: Roots,
  from: Date,
  to: Date,
  index?: ItemIndex,
): OccurrenceEntry<AppMetadata>[] {
  const result: OccurrenceEntry<AppMetadata>[] = []

  const { series: seriesList, standalones, childrenByOwnerId } = index ?? buildItemIndex(items)

  // ── Expand each series ────────────────────────────────────────────────────
  for (const series of seriesList) {
    const children = childrenByOwnerId.get(series.id) ?? []

    const expandable: ExpandNode<OccurrenceMetadata> = {
      date:     series.date,
      time:     series.time,
      repeat:   series.repeat,
      done:     series.metadata.done,
      metadata: series.metadata,
      instances: children.map(c => ({
        date:     c.date,
        time:     c.noTime ? '' : c.time,
        excluded: c.excluded,
        done:     c.metadata.done,
        id:       c.id,
        metadata: c.metadata,
      })),
    }

    const raw = expandNode(expandable, from, to)

    // Map each emitted occurrence back to the exact override child it came from
    // via `overrideId`. Keying by child id (not by minute) is what lets two
    // overrides on the same date/time each keep their own identity + metadata;
    // a minute-keyed map would collapse them to whichever child was inserted last.
    const childById = new Map(children.map(c => [c.id, c]))

    for (const occ of raw) {
      const { jsTime } = occ
      const override = occ.overrideId ? childById.get(occ.overrideId) : undefined

      const occMeta: OccurrenceMetadata = override
        ? { ...series.metadata, ...override.metadata }
        : series.metadata
      result.push({
        date:    occ.date,
        time:    occ.time || null,
        source:  occ.source,
        entryKey: series.entryKey,
        id:      override
          ? override.id
          : generatedOccId(series.id, occ.date, occ.time),
        ownerId: series.id,
        metadata: { ...joinFileMeta(series.entryKey, occMeta, roots), jsTime },
      })
    }
  }

  // ── Emit standalone occurrences ───────────────────────────────────────────
  // Multi-day events emit a single occurrence on their start date, identical to
  // any other event. The span is inferred from `duration` by callers via
  // parseDurationDays — nothing is stored in the model.
  for (const occ of standalones) {
    const jsTime = nodeDateTime({ date: occ.date, time: occ.time })
      ?? parseDateString(occ.date)
    if (!jsTime || jsTime < from || jsTime > to) continue
    result.push({
      date:    occ.date,
      time:    occ.time,
      source:  occ.source,
      entryKey: occ.entryKey,
      id:      occ.id,
      excluded: occ.excluded,
      metadata: { ...joinFileMeta(occ.entryKey, occ.metadata, roots), jsTime },
    })
  }

  return dedupeAndSort(result)
}

/**
 * Like expandRange, but also generates a virtual occurrence for every
 * subsequent day that a multi-day standalone event covers within [from, to].
 * The start-date occurrence is already produced by expandRange; this helper
 * adds days 2..N so callers don't need to scatter that logic across views.
 * Result is deduplicated by (entryKey, jsTime) and sorted by jsTime.
 *
 * `index` — see expandRange's own doc comment; passed through unchanged.
 */
export function expandWithMultiday(
  items: StoreItem[],
  roots: Roots,
  from: Date,
  to: Date,
  index?: ItemIndex,
): OccurrenceEntry<AppMetadata>[] {
  const resolvedIndex = index ?? buildItemIndex(items)
  const occs = expandRange(items, roots, from, to, resolvedIndex)

  const extraMultiday = resolvedIndex.standalones
    .flatMap(i => {
      const days = parseDurationDays(i.metadata.duration)
      if (!days || days < 2) return []
      const startD = parseDateString(i.date)
      if (!startD) return []
      const extras: OccurrenceEntry<AppMetadata>[] = []
      for (let d = 1; d < days; d++) {
        const coveredDate = startOfDay(addDays(startD, d))
        if (coveredDate < from || coveredDate > to) continue
        extras.push({
          ...i,
          source: 'explicit' as const,
          metadata: { ...joinFileMeta(i.entryKey, i.metadata, roots), jsTime: coveredDate },
        })
      }
      return extras
    })

  return dedupeAndSort([...occs, ...extraMultiday])
}

// ─────────────────────────────────────────────────────────────────────────────
// PER-KEY SEEK  (bounded, ascending — the alternative to expand-then-filter)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How far back the overdue pass expands, and — since `fileOccurrence.ts`'s
 * per-key resolution binds its own backward reach to the same number — the
 * app's one definition of "how far back does overdue reach". Lives here
 * rather than in `calendar/` (its only reader until now) because `model/`
 * may not import outward (invariant 1) and a root-level file may not deep-
 * import a feature module either; `calendar/overduePool.ts` imports it from
 * here instead of declaring its own.
 */
export const OVERDUE_LOOKBACK_DAYS = 365

/**
 * Ascending, lazy per-series occurrence stream, used by `firstOccurrenceFrom`'s
 * per-key seek. Reuses `buildInstanceOverrides`/`emitSlotOccs` so a slot
 * carrying an override child resolves identically to `expandRange`'s own
 * handling of it — including a slot that lands on more than one override.
 *
 * `after_completion` (and any non-`schedule` shape) is bounded by its own
 * instances rather than an open-ended rule, so materialising it via
 * `expandNode` in one shot is cheap — the laziness this function exists for
 * only matters for `schedule`, whose date walk can otherwise run for years.
 * `expandNode`'s own doc notes it does not always emit in time order (nested
 * child series are appended last); that hazard never triggers for a node built
 * from one file's own items, since those children are always plain `StoreOcc`
 * and never carry their own `repeat` — sorted anyway, since it is free at
 * this size.
 *
 * For `schedule`, off-anchor override instants are precomputed (small — an
 * `instances:` list is a handful of entries) and merged against the lazy
 * `iterScheduledDates` walk by ascending instant, coalescing a generated date
 * and an override that land on the same slot into one `emitSlotOccs` call —
 * exactly the coincidence `findOverridesAt` already tests for, reused here
 * rather than re-derived so the two can never disagree about what "the same
 * slot" means.
 */
function* iterSeriesSlots(
  node: ExpandNode<OccurrenceMetadata>,
  from: Date,
  horizon: Date,
): Generator<ExpandedOcc<OccurrenceMetadata>> {
  const anchor = nodeDateTime(node)
  if (!anchor) return

  if (node.repeat?.type !== 'schedule') {
    yield* [...expandNode(node, from, horizon)].sort((a, b) => a.jsTime.getTime() - b.jsTime.getTime())
    return
  }

  const overrides = buildInstanceOverrides(node)
  const consumed = new Set<InstanceOverride<OccurrenceMetadata>>()

  const overrideInstants = overrides
    .map(o => ({ o, instant: o.hasTime ? new Date(o.ms) : o.matchDate }))
    .filter((x): x is { o: InstanceOverride<OccurrenceMetadata>; instant: Date } =>
      x.instant !== null && x.instant >= from && x.instant <= horizon)
    .sort((a, b) => a.instant.getTime() - b.instant.getTime())
  let ovIdx = 0

  const genIter = iterScheduledDates(anchor, node.time, node.repeat, from, horizon)
  let anchorPending = anchor >= from && anchor <= horizon
  function pullGenerated(): Date | null {
    if (anchorPending) { anchorPending = false; return anchor }
    const r = genIter.next()
    return r.done ? null : r.value
  }

  function emitGenerated(jsDate: Date): ExpandedOcc<OccurrenceMetadata>[] {
    const matching = findOverridesAt(overrides, jsDate).filter(o => !consumed.has(o))
    if (matching.length === 0) {
      const occ = makeOcc(node, node, jsDate, null, 'generated')
      return occ ? [occ] : []
    }
    const out: ExpandedOcc<OccurrenceMetadata>[] = []
    for (const ov of matching) {
      consumed.add(ov)
      const occ = makeOcc(node, ov.eff, jsDate, ov, 'generated')
      if (occ) out.push(occ)
    }
    return out
  }

  // Mirrors expandNode's own off-grid instance loop (an override whose own
  // date/time doesn't land on any generated slot), but per-override rather
  // than checked against a materialised `generatedMs` set.
  function emitOffGrid(ov: InstanceOverride<OccurrenceMetadata>): ExpandedOcc<OccurrenceMetadata>[] {
    if (consumed.has(ov)) return []
    consumed.add(ov)
    if (ov.eff.excluded) return []
    const jsDate = ov.hasTime ? new Date(ov.ms) : ov.matchDate!
    const spec = jsDateToSpec(jsDate)
    return [{
      date:       ov.child.date || (spec.date ?? ''),
      time:       ov.eff.time,
      jsTime:     jsDate,
      source:     'explicit',
      overrideId: ov.child.id,
      metadata:   ov.eff.metadata,
    }]
  }

  let genPeek = pullGenerated()
  while (genPeek !== null || ovIdx < overrideInstants.length) {
    const ovEntry = ovIdx < overrideInstants.length ? overrideInstants[ovIdx]! : null
    // Defer to the generated slot whenever it coincides with the pending
    // override, whatever the two instants' raw ms happen to be (a date-only
    // override on a timed series sorts earlier than the slot it overrides) —
    // emitGenerated's own findOverridesAt call is what actually resolves it.
    const coincides = genPeek !== null && ovEntry !== null && findOverridesAt([ovEntry.o], genPeek).length > 0
    if (genPeek !== null && (ovEntry === null || coincides || genPeek.getTime() < ovEntry.instant.getTime())) {
      yield* emitGenerated(genPeek)
      genPeek = pullGenerated()
    } else {
      yield* emitOffGrid(ovEntry!.o)
      ovIdx++
    }
  }
}

/**
 * Bounded seek: the first occurrence among `items` (one file's own items)
 * satisfying `pred`, walking ascending from `from` and giving up at `horizon`.
 *
 * Built for `fileOccurrence.ts`'s per-key resolution, which used to expand
 * the whole `[from, horizon]` window per key just to pick one representative
 * (vault-scaling survey, finding #2). Each item gets its own lazily-pulled
 * ascending stream — a series via `iterSeriesSlots`, a standalone as a
 * single-element one — merged by `jsTime` and pulled one value at a time, so
 * a series with thousands of occurrences in the window costs only as many
 * pulls as it takes `pred` to match (typically one or two). `items.length` is
 * small (one file's own occurrences), so the linear scan for the next-lowest
 * stream on each pull is cheap.
 *
 * Only safe for a predicate that may return the *first* ascending match as
 * the answer — not for an extremal-*last* query, which needs the whole
 * window materialised (see `fileOccurrence.ts`'s rule 5).
 *
 * `index` is an optional pre-built `ItemIndex`, same as `expandRange`'s own
 * — pass one when a caller already built one for the same `items` (e.g.
 * `resolveOneKey` also calls `expandRange` for its back window) so the two
 * don't each classify `items` from scratch.
 */
export function firstOccurrenceFrom(
  items: StoreItem[],
  roots: Roots,
  from: Date,
  horizon: Date,
  pred: (occ: OccurrenceEntry<AppMetadata>) => boolean,
  index?: ItemIndex,
): OccurrenceEntry<AppMetadata> | null {
  interface SeekOcc {
    date:      string
    time:      string | null
    jsTime:    Date
    source:    'generated' | 'explicit'
    entryKey:  EntryKey
    id:        string
    ownerId?:  string
    excluded?: boolean
    metadata:  OccurrenceMetadata
  }

  const { series, standalones, childrenByOwnerId } = index ?? buildItemIndex(items)

  function* seriesStream(s: StoreSeries): Generator<SeekOcc> {
    const children = childrenByOwnerId.get(s.id) ?? []
    const node: ExpandNode<OccurrenceMetadata> = {
      date:     s.date,
      time:     s.time,
      repeat:   s.repeat,
      done:     s.metadata.done,
      metadata: s.metadata,
      instances: children.map(c => ({
        date: c.date, time: c.noTime ? '' : c.time, excluded: c.excluded, done: c.metadata.done, id: c.id, metadata: c.metadata,
      })),
    }
    const childById = new Map(children.map(c => [c.id, c]))
    for (const occ of iterSeriesSlots(node, from, horizon)) {
      const override = occ.overrideId ? childById.get(occ.overrideId) : undefined
      const occMeta: OccurrenceMetadata = override ? { ...s.metadata, ...override.metadata } : s.metadata
      yield {
        date:     occ.date,
        time:     occ.time || null,
        jsTime:   occ.jsTime,
        source:   occ.source,
        entryKey: s.entryKey,
        id:       override ? override.id : generatedOccId(s.id, occ.date, occ.time),
        ownerId:  s.id,
        metadata: occMeta,
      }
    }
  }

  function* standaloneStream(occ: StoreOcc): Generator<SeekOcc> {
    const jsTime = nodeDateTime({ date: occ.date, time: occ.time }) ?? parseDateString(occ.date)
    if (!jsTime || jsTime < from || jsTime > horizon) return
    yield {
      date: occ.date, time: occ.time, jsTime, source: occ.source,
      entryKey: occ.entryKey, id: occ.id, excluded: occ.excluded, metadata: occ.metadata,
    }
  }

  interface Cursor { gen: Generator<SeekOcc>; peek: IteratorResult<SeekOcc> }

  // `IteratorResult<T>.value` is `T | TReturn` (TReturn defaults to `any` for
  // a bare `Generator<T>`), so accessing `.peek.value` straight off a `Cursor`
  // resolves to `any` unless it's narrowed against that exact `.peek.done`
  // check in the same expression — this is the one place that happens.
  function peeked(c: Cursor): SeekOcc | null {
    return c.peek.done ? null : c.peek.value
  }

  const cursors: Cursor[] = [...series.map(seriesStream), ...standalones.map(standaloneStream)]
    .map(gen => ({ gen, peek: gen.next() }))

  for (;;) {
    let minIdx = -1
    let minVal: SeekOcc | null = null
    for (let i = 0; i < cursors.length; i++) {
      const val = peeked(cursors[i]!)
      if (val !== null && (minVal === null || val.jsTime.getTime() < minVal.jsTime.getTime())) {
        minIdx = i
        minVal = val
      }
    }
    if (minIdx === -1 || minVal === null) return null

    const cursor = cursors[minIdx]!
    cursor.peek = cursor.gen.next()

    const occ: OccurrenceEntry<AppMetadata> = {
      date:     minVal.date,
      time:     minVal.time,
      source:   minVal.source,
      entryKey: minVal.entryKey,
      id:       minVal.id,
      ownerId:  minVal.ownerId,
      excluded: minVal.excluded,
      metadata: { ...joinFileMeta(minVal.entryKey, minVal.metadata, roots), jsTime: minVal.jsTime },
    }
    if (pred(occ)) return occ
  }
}

