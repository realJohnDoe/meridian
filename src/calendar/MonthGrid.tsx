import { useMemo, type CSSProperties } from 'react'
import { differenceInCalendarDays } from 'date-fns'
import { Circle } from 'lucide-react'
import { useStore } from '@/store'
import { occKind, occState, shownAs, type OccHue, type OccPainter } from '@/occView'
import type { Occurrence } from '@/types'

import { fmtT, parseDurationDays, parseMonth, dayRange } from '@/model'
import { sameDay } from '@/format'
import { sortOccs, isDimmed } from './occSort'
import { computeMultidayLanes, compactRowLanes, visibleLaneCount } from './computeMultidayLanes'
import { maxVisibleFor, ROW_GAP } from './snapCarousel'
import { CELL_CLASS, MONTH_NUMBER_CLASS, OCC_LIST_CLASS, MONTH_PILL_CLASS } from './timelineGeometry'
import { monthGridCells } from './monthGridCells'
import { weekdayClasses } from './weekdayClasses'

const EMPTY: Occurrence[] = []
import { useExpandWithMultiday } from './useExpandWithMultiday'
import { useNow } from './useNow'
import { useToday, useOccPainter, useMediaQuery, useOpenEntry, useReadyAfterMount } from '@/hooks'
import { useCalendarFilter } from './useCalendarFilter'
import { SurfaceButton } from '@/components/primitives/surface-button'
import { cn } from '@/lib/cn'
import { OccurrencePill } from './OccurrencePill'
import { EMPTY_EXPANSION_WINDOW } from './deferredExpansionWindow'


// Entry hues can fall below 3:1 on today's weekday fill, so entries there are
// ringed in its text colour. Chips draw it inset, as their list clips anything
// outside them; bars outside, so a bar doesn't thin along its other days.
const TODAY_RING = 'ring-1 ring-weekday-foreground'
// A done entry's tint is translucent, and its ink can't read on the weekday
// fill: there it is mixed with the plain sheet instead. Set --pill-hue with it.
const DONE_ON_TODAY = 'bg-pill-on-sheet hover:bg-pill-on-sheet'
const pillHue = (hue: OccHue) => ({ '--pill-hue': `var(--${hue === 'neutral' ? 'muted-foreground' : hue})` }) as CSSProperties

// ── CalCell ───────────────────────────────────────────────────
interface CalCellProps {
  date: Date
  other: boolean
  dayOccs: Occurrence[]
  today: Date
  maxVisible: number
  rowH: number
  reservedLanes: number
  hiddenBarCount: number
  barCoverCount: number
  onDayClick: (date: Date) => void
  /** Present from `sm` up, where pills are wide enough to tap: each pill then
   *  opens its entry. Absent on phones, where the whole cell is the day link. */
  onOpenEntry?: (occ: Occurrence) => void
  /** Passed down rather than hooked per cell — one store subscription per
   *  pane instead of one per day (see `useOccPainter`). */
  painter: OccPainter
}

// No memo() here — all props are read directly in the body (no unused
// "force refresh" prop like AgendaRow's `tick`), and `dayOccs`/`today`
// stay reference-stable across unrelated MonthGrid renders (the compiler
// auto-caches occsByDay, and useToday only updates at midnight), so the
// React Compiler's own per-prop memoization already skips this render when
// nothing relevant changed.
function CalCell({ date, other, dayOccs, today, maxVisible, rowH, reservedLanes, hiddenBarCount, barCoverCount, onDayClick, onOpenEntry, painter }: CalCellProps) {
  const isToday = sameDay(date, today)
  const weekday = weekdayClasses(date)

  // Untimed tasks don't get a chip: the open ones are counted under the day's
  // chips, and the done ones are left to the day view.
  const isUntimedTask = (o: Occurrence) => occKind(o) === 'task' && !fmtT(o.time)
  const chips = dayOccs.filter(o => !isUntimedTask(o))
  const openTasks = dayOccs.filter(o => isUntimedTask(o) && occState(o) !== 'done').length

  const occCount = chips.length + barCoverCount
  const ariaLabel = [
    date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', ...(date.getFullYear() !== today.getFullYear() && { year: 'numeric' }) }),
    isToday ? 'today' : '',
    occCount ? `${occCount} event${occCount !== 1 ? 's' : ''}` : '',
    openTasks ? `${openTasks} open task${openTasks !== 1 ? 's' : ''}` : '',
  ].filter(Boolean).join(', ')

  // The bottom line holds "+N" and the task count together. Reserve it whenever
  // either shows, so the lines never exceed what MonthView measured as fitting.
  const capacity = Math.max(1, maxVisible - reservedLanes)
  const overflowing = chips.length > capacity - (openTasks ? 1 : 0) || hiddenBarCount > 0
  const shown = overflowing ? Math.max(0, capacity - 1) : chips.length
  const hiddenCount = (chips.length - shown) + hiddenBarCount

  // The day button is a sibling layer behind the content, not an ancestor of
  // the pills — nested buttons are invalid HTML. The content layer is
  // pointer-events-none so the empty area and "+N" fall through to it; pills
  // opt back in.
  return (
    <div className={cn(CELL_CLASS, 'relative', other && 'bg-transparent', isToday ? [weekday.head, 'hover-layer forced-colors:outline-2 forced-colors:-outline-offset-2'] : 'hover:bg-muted')}>
      <SurfaceButton
        className={cn(
          'absolute inset-0 h-full w-full rounded-[inherit] focus-visible:ring-inset focus-visible:ring-ring',
          isToday && 'active:bg-current-tint focus-visible:ring-weekday-foreground',
        )}
        onClick={() => onDayClick(date)}
        aria-label={ariaLabel}
      />
      <span className={cn(MONTH_NUMBER_CLASS, 'pointer-events-none relative', !isToday && (other ? 'text-muted-foreground' : weekday.number))}>{date.getDate()}</span>
      <div
        className={cn(OCC_LIST_CLASS, 'pointer-events-none relative')}
        style={reservedLanes ? { marginTop: reservedLanes * (rowH + ROW_GAP) } : undefined}
      >
        {chips.slice(0, shown).map(o => (
          <OccurrencePill
            key={`${o.entryKey}-${o.date}`}
            entryKey={o.entryKey}
            hue={painter.hue(o)}
            style={isToday ? pillHue(painter.hue(o)) : undefined}
            dimmed={isDimmed(o)}
            done={o.metadata.done}
            title={shownAs(o).title}
            occId={o.id}
            onClick={onOpenEntry && (() => onOpenEntry(o))}
            className={cn(
              MONTH_PILL_CLASS, 'w-full', onOpenEntry && 'pointer-events-auto',
              isToday && [TODAY_RING, 'ring-inset', isDimmed(o) && DONE_ON_TODAY],
            )}
          />
        ))}
        {(overflowing || openTasks > 0) && (
          <div className={cn('mt-auto flex shrink-0 items-center gap-1.5 h-3.5 sm:h-6 text-[0.8125rem] leading-none sm:text-2xs text-foreground px-0.5 sm:px-1', isToday && 'text-weekday-foreground')}>
            {overflowing && <span>+{hiddenCount}</span>}
            {openTasks > 0 && (
              <span className="flex items-center gap-0.5">
                <Circle className="size-2.5 shrink-0" strokeWidth={2.5} aria-hidden />
                {openTasks}
                <span className="max-sm:hidden">{openTasks === 1 ? 'task' : 'tasks'}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ── MonthGrid ─────────────────────────────────────────────────
// One pane of the month carousel — self-contained so React can key panes by
// month string and preserve/discard instances independently as the carousel
// scrolls. Owns its own store subscriptions (rather than MonthView owning
// them and passing occurrences down) so that an unrelated store touch only
// re-renders the panes that actually read the changed data, instead of
// invalidating all three panes on every done-toggle.
interface Props {
  monthKey: string
  ws: number // locale week-start (0=Sun..6=Sat), passed as a primitive so panes stay stable across MonthView re-renders
  rowH: number
  barTop: number
  gridH: number
  onDayClick: (date: Date) => void
}

export default function MonthGrid({ monthKey, ws, rowH, barTop, gridH, onDayClick }: Props) {
  const month = useMemo(() => parseMonth(monthKey), [monthKey])
  const today = useToday()
  const painter = useOccPainter()
  const items = useStore(s => s.items)
  const roots = useStore(s => s.roots)
  const { filterOccs } = useCalendarFilter()
  const openEntry = useOpenEntry()
  const pillsOpenEntry = useMediaQuery('(min-width: 640px)') // Tailwind `sm`

  const m = month.getMonth()
  const y = month.getFullYear()

  // Sort clock for occsByDay below. Only this pane can have an occurrence cross
  // the now-boundary: in a past month everything is already past, in a future
  // month everything is still future, so the other two carousel panes freeze at
  // whatever they mounted with (same `enabled` trick as DayPane).
  const showsToday = today.getFullYear() === y && today.getMonth() === m
  const now = useNow(60_000, showsToday)

  // Every pane here is a fresh mount (keyed by monthKey at MonthView's own
  // wrapping div — see useCarousel), so this is `false` for exactly the
  // pane's first commit. While it is, the occurrence expansion below
  // requests a cheap, reliably-empty window instead of this pane's real one,
  // filling in on a follow-up low-priority render instead of landing in the
  // same commit that mounts this pane. See useReadyAfterMount. DayPane/
  // WeekPane no longer use this trick — they skip expansion for a non-centre
  // pane outright instead of merely deferring it a tick (see their own
  // `live` prop) — but a month pane is 42 day cells, not 168 hour-cell
  // buttons, so it doesn't carry the DOM cost that motivated the switch, and
  // is left alone here.
  const ready = useReadyAfterMount()

  // useExpandWithMultiday caches by (fromMs, toMs, items structure, roots) so
  // non-structural edits (done-toggle, priority change) skip re-expansion here
  // just as they do in Agenda and Day views. Multiday events emit both a root
  // occurrence (start day) and one virtual occurrence per subsequent covered
  // day (see expandWithMultiday) — we partition those below rather than
  // switching data sources, since the shared cache already has everything we need.
  const { from: monthFrom, to: monthTo } = ready ? dayRange(new Date(y, m, 1), new Date(y, m + 1, 0)) : EMPTY_EXPANSION_WINDOW
  const allOccs = useExpandWithMultiday(items, roots, monthFrom, monthTo)

  // Cell grid depends only on month shape and locale week-start — independent
  // of occurrences. No `minWeeks`: MonthGrid's row count varies with the
  // month (4-6), unlike MiniMonth's fixed-height quick-nav grid, which pads
  // up to 6 (see monthGridCells's own doc comment).
  const cells = useMemo(() => monthGridCells(y, m, ws), [y, m, ws])

  // Partition into single-day occurrences (bucketed per day, as occurrence rows) and
  // multiday occurrences (one root entry per event, deduped from the root +
  // per-day-virtual-occurrence set expandWithMultiday produces).
  const { occsByDay, multidayLanes } = (() => {
    const dayMap = new Map<string, Occurrence[]>()
    const rootsById = new Map<string, Occurrence>()

    for (const o of filterOccs(allOccs)) {
      const days = parseDurationDays(o.metadata.duration) ?? 1
      if (days < 2) {
        if (!o.metadata.jsTime) continue
        const d = o.metadata.jsTime
        const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
        const arr = dayMap.get(key)
        if (arr) arr.push(o)
        else dayMap.set(key, [o])
        continue
      }
      const existing = rootsById.get(o.id)
      if (!existing || (o.metadata.jsTime?.getTime() ?? 0) < (existing.metadata.jsTime?.getTime() ?? 0)) {
        rootsById.set(o.id, o)
      }
    }
    // `now` is the ticking value from useNow above, not a `new Date()` read
    // here. Reading the clock inline used to look safe — this partition isn't
    // in a useMemo, and the React Compiler does not in fact memoize it (it
    // gives MonthGrid only a 4-slot cache, for parseMonth(monthKey) and the
    // returned JSX; verify with `grep -c memo_cache_sentinel` over this
    // component's range in dist/assets/calendar-*.js). But "recomputed on
    // every render" is not the same as "current": nothing schedules a render
    // when the clock crosses an occurrence boundary, so a pane sitting idle at
    // 13:59 kept sorting a 14:00 event as active long past 14:00. sortOccs
    // needs sub-day precision — occState compares jsTime and jsTime+duration
    // against `now`, not just startOfDay(now) — so `today` alone won't do.
    for (const [k, arr] of dayMap) dayMap.set(k, sortOccs(arr, now))
    return { occsByDay: dayMap, multidayLanes: computeMultidayLanes([...rootsById.values()]) }
  })()

  const weekRows = Math.ceil(cells.length / 7)
  const weekRowsArr = Array.from({ length: weekRows }, (_, i) => cells.slice(i * 7, i * 7 + 7))
  const maxVisible = maxVisibleFor(gridH, weekRows, rowH)

  return (
    <div className="flex flex-col gap-[3px] flex-1">
      {weekRowsArr.map(row => {
        // `nc` above pads cells to a whole multiple of 7, so every row is full.
        const rowStart = row[0]!.date
        const rowEnd = row[6]!.date
        const rowKey = `${rowStart.getFullYear()}-${rowStart.getMonth()}-${rowStart.getDate()}`
        const rowLanesRaw = multidayLanes.filter(l => l.startD <= rowEnd && l.endD >= rowStart)
        // Compact this row's (possibly sparse) global lanes to a dense range
        // before laying out — see compactRowLanes. Every downstream use of
        // `.lane` below (reservedLanes, hiddenBarCount, shownBars, gridRow)
        // reads the compacted value.
        const laneMap = compactRowLanes(rowLanesRaw.map(l => l.lane))
        const rowBars = rowLanesRaw.map(l => ({
          ...l,
          lane: laneMap.get(l.lane)!,
          startCol: Math.max(0, differenceInCalendarDays(l.startD, rowStart)),
          endCol: Math.min(6, differenceInCalendarDays(l.endD, rowStart)),
          continuesLeft: l.startD < rowStart,
          continuesRight: l.endD > rowEnd,
        }))
        const shownLanes = visibleLaneCount(laneMap.size, maxVisible)
        const shownBars = rowBars.filter(b => b.lane < shownLanes)
        const todayCol = row.findIndex(c => sameDay(c.date, today))

        return (
          <div key={rowKey} className="relative flex-1">
            <div className="grid grid-cols-7 gap-[3px] h-full">
              {row.map(({ date, other }) => {
                const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
                const col = differenceInCalendarDays(date, rowStart)
                const dayBars = rowBars.filter(b => b.startCol <= col && col <= b.endCol)
                // Reserve blank lanes per-day based only on the bars that cover
                // THIS day, so a day past the end of a multiday bar reclaims that
                // lane for its own single-day occurrence rows instead of leaving it blank.
                const dayLaneCount = dayBars.reduce((max, b) => Math.max(max, b.lane + 1), 0)
                const reservedLanes = Math.min(shownLanes, dayLaneCount)
                const hiddenBarCount = dayBars.filter(b => b.lane >= reservedLanes).length
                return (
                  <CalCell
                    key={key}
                    date={date}
                    other={other}
                    dayOccs={occsByDay.get(key) ?? EMPTY}
                    today={today}
                    maxVisible={maxVisible}
                    rowH={rowH}
                    reservedLanes={reservedLanes}
                    hiddenBarCount={hiddenBarCount}
                    barCoverCount={dayBars.length}
                    onDayClick={onDayClick}
                    onOpenEntry={pillsOpenEntry ? o => void openEntry(o) : undefined}
                    painter={painter}
                  />
                )
              })}
            </div>
            {shownBars.length > 0 && (
              <div
                className="absolute inset-x-0 pointer-events-none grid grid-cols-7 gap-x-[3px] gap-y-0.5"
                style={{ top: barTop, gridAutoRows: rowH || undefined }}
              >
                {shownBars.map(b => {
                  const dayEndOcc = { ...b.occ, metadata: { ...b.occ.metadata, jsTime: b.endD } }
                  const dimmed = isDimmed(dayEndOcc)
                  const coversToday = b.startCol <= todayCol && todayCol <= b.endCol
                  return (
                    <OccurrencePill
                      key={b.occ.id}
                      style={{ gridColumn: `${b.startCol + 1} / span ${b.endCol - b.startCol + 1}`, gridRow: b.lane + 1, ...(coversToday && pillHue(painter.hue(dayEndOcc))) }}
                      entryKey={b.occ.entryKey}
                      hue={painter.hue(dayEndOcc)}
                      dimmed={dimmed}
                      done={b.occ.metadata.done}
                      title={shownAs(b.occ).title}
                      continuesLeft={b.continuesLeft}
                      continuesRight={b.continuesRight}
                      chevronHiddenOnMobile
                      // The margin mirrors the day cell's horizontal padding so a
                      // single-column bar aligns exactly with a single-day occurrence row.
                      className={cn(MONTH_PILL_CLASS, 'mx-0.5 sm:mx-1', coversToday && [TODAY_RING, dimmed && DONE_ON_TODAY])}
                    />
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
