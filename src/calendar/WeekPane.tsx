import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store'
import { cn } from '@/lib/cn'
import type { Occurrence, EditScope } from '@/types'
import { fmtT, fmtISO, parseDurationDays, dayRange } from '@/model'
import { sameDay, fmtShort } from '@/format'
import { sortOccs } from './occSort'
import { AllDayStrip } from './AllDayStrip'
import { useExpandWithMultiday } from './useExpandWithMultiday'
import { useToday, useReadyAfterMount } from '@/hooks'
import { useFilteredOccs } from './useCalendarFilter'
import { useNow } from './useNow'
import { computeColumns, capColumns } from './computeColumns'
import { TimedBlock } from './TimedBlock'
import { useCalendarWeekStartsOn } from './calendarLocale'
import { daysFrom, weekNumberFor, weekStartFor } from './weekRange'
import { GUTTER, COL_RIGHT_PAD, BADGE_CLASS, HP, TOP_PAD, MORE_WIDTH } from './timelineGeometry'
import { dayHeadClass, DayHeadText } from './DayHead'
import { TimelineScroller, AllDaySlot, HourCells, NowLine } from './timelineScaffold'

interface LiveWeekDayColumnsProps {
  days: Date[]
  clockValue: Date
  today: Date
  now: Date
  onCreate?: (date: Date, time: string, duration: string) => void
  onOpen: (occ: Occurrence, scope?: EditScope) => void
  onDayClick: (date: Date) => void
  hour12: boolean
  /** Whether to render the hour-cell buttons — see WeekPane's `live`. */
  live: boolean
}

// Last measured day-column width, shared by every pane (see dayWidth below).
let lastDayWidth = 0

// The hour timeline's day columns, occurrence expansion included. See
// WeekPane's `filled` for why this (and AllDayStrip above) are separate mounts
// from TimelineScroller rather than a hook call inside WeekPane itself:
// TimelineScroller has to stay the same instance while they mount.
function LiveWeekDayColumns({ days, clockValue, today, now, onCreate, onOpen, onDayClick, hour12, live }: LiveWeekDayColumnsProps) {
  const items = useStore(s => s.items)
  const roots = useStore(s => s.roots)
  const { from, to } = dayRange(days[0]!, days.at(-1)!)
  const wOccs = useFilteredOccs(useExpandWithMultiday(items, roots, from, to))

  // Timed single-day occurrences, bucketed per day and column-packed — the
  // hour timeline's concern. Untimed/multiday occurrences are
  // AllDayStrip's, computed from the same (cache-shared) window.
  const colsByDay = useMemo(() => {
    const timedMap = new Map<string, Occurrence[]>()
    for (const o of wOccs) {
      if ((parseDurationDays(o.metadata.duration) ?? 1) >= 2) continue
      if (!o.metadata.jsTime) continue
      if (!fmtT(o.time)) continue
      const key = fmtISO(o.metadata.jsTime)
      const arr = timedMap.get(key)
      if (arr) arr.push(o); else timedMap.set(key, [o])
    }
    const colsByDay = new Map<string, ReturnType<typeof computeColumns>>()
    for (const [k, arr] of timedMap) colsByDay.set(k, computeColumns(sortOccs(arr, clockValue)))
    return colsByDay
  }, [wOccs, clockValue])

  // How many colliding events fit side by side depends on the real column width.
  const rowRef = useRef<HTMLDivElement>(null)
  // A new pane starts from the last measured width: unmeasured, capColumns
  // caps nothing and every colliding event mounts for one throwaway render.
  const [dayWidth, setDayWidth] = useState(lastDayWidth)
  useLayoutEffect(() => {
    const row = rowRef.current!
    const measure = () => {
      lastDayWidth = (row.firstElementChild as HTMLElement).offsetWidth || lastDayWidth
      setDayWidth(lastDayWidth)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(row)
    return () => ro.disconnect()
  }, [days.length])

  return (
    // Day columns — each one is its own positioning context for its hour
    // cells and event blocks, so TimedBlock's column-relative geometry needs
    // no shared gutter-inset wrapper the way DayPane's does (there,
    // "columns" are overlapping events within one day; here they're the days
    // themselves). That's also why HourCells and NowLine are repeated per
    // day here and rendered once there.
    <div ref={rowRef} className="absolute inset-y-0 flex gap-1" style={{ left: GUTTER, right: COL_RIGHT_PAD }}>
      {days.map(d => {
        const dKey = fmtISO(d)
        const isToday = sameDay(d, today)
        const { shown, hidden } = capColumns(colsByDay.get(dKey) ?? [], dayWidth)
        // Hoisted out of the hourAriaLabel closure below, which HourCells
        // calls once per hour cell: fmtShort is an Intl date format, and
        // leaving it inside meant 7 columns × HOURS × PANE_COUNT panes of
        // them — profiled at ~740ms of the frame that froze a swipe. The
        // label is per column, so it only ever needed computing here.
        const dayLabel = fmtShort(d)
        return (
          <div key={dKey} className="relative flex-1 min-w-0">
            {live && (
              <HourCells
                date={d}
                hour12={hour12}
                onCreate={onCreate}
                hourAriaLabel={t => `Create event on ${dayLabel} at ${t}`}
              />
            )}

            {/* Current-time indicator, scoped to today's own column —
                the default full span of whatever container it sits in,
                which here is one day column rather than DayPane's canvas. */}
            {isToday && <NowLine now={now} />}

            {/* Timed event blocks for this day */}
            {shown.map(({ occ, dh, colIndex, totalCols, reserve }) => (
              <TimedBlock
                key={occ.id}
                o={occ}
                dh={dh}
                colIndex={colIndex}
                totalCols={totalCols}
                reserve={reserve}
                hour12={hour12}
                onOpen={onOpen}
                compact
              />
            ))}

            {/* The events that didn't fit; the day view has room for them. */}
            {hidden.map(({ startMs, endMs, count }) => {
              const from = new Date(startMs)
              return (
                <button
                  key={startMs}
                  type="button"
                  className="absolute right-0 flex items-start justify-center pt-1 bg-muted text-2xs font-semibold text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  style={{
                    top: (from.getHours() + from.getMinutes() / 60) * HP + TOP_PAD + 1,
                    height: ((endMs - startMs) / 3_600_000) * HP - 4,
                    width: MORE_WIDTH,
                  }}
                  onClick={() => onDayClick(d)}
                  aria-label={`${count} more on ${dayLabel}`}
                >
                  +{count}
                </button>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

// ── WeekPane ──────────────────────────────────────────────────
// One pane of the week carousel — self-contained so React can key panes by
// first-day string and preserve/discard instances independently as the
// carousel scrolls, mirroring DayPane. Owns its own store subscriptions and
// its own vertical scroller — see WeekView for how scroll position is
// mirrored across panes so it carries over a swipe.
//
// Three occurrence classes get three different treatments:
//   - multiday events -> spanning bars in the all-day strip (never hidden —
//     see compactRowLanes; unlike MonthGrid there's no lane cap here, since
//     the strip scrolls past ~4 lanes instead of boxing into a fixed cell)
//   - untimed single-day occurrences -> single-column pills in the strip,
//     stacked below whatever bars cover that day
//   - timed single-day occurrences -> positioned on the hour timeline, one
//     independently-packed column-group per day (computeColumns per day)
interface Props {
  startKey: string // YYYY-MM-DD, the first day shown
  dayCount: number
  onOpen: (occ: Occurrence, scope?: EditScope) => void
  /** Called when the user clicks empty timeline space to start a new event at that time. */
  onCreate?: (date: Date, time: string, duration: string) => void
  onDayClick: (date: Date) => void
  registerScroller: (key: string, el: HTMLDivElement | null) => void
  onVerticalScroll: (key: string, scrollTop: number) => void
  getInitialScrollTop: () => number
  /**
   * Whether this is the carousel's centre pane. Defaults to `true` — see
   * DayPane's matching prop. WeekView passes `i === CENTER_PANE`.
   */
  live?: boolean
}

export default function WeekPane(props: Props) {
  const { startKey, dayCount, onOpen, onCreate, onDayClick, registerScroller, onVerticalScroll, getInitialScrollTop } = props
  const live = props.live ?? true
  // An off-centre pane fills in just after it mounts, as MonthGrid's do.
  const ready = useReadyAfterMount()
  const filled = live || ready

  const days = useMemo(() => {
    const [y = NaN, m = NaN, d = NaN] = startKey.split('-').map(Number)
    return daysFrom(new Date(y, m - 1, d), dayCount)
  }, [startKey, dayCount])
  const ws = useCalendarWeekStartsOn()
  // The first day's week: a three-day page can start midweek and run into the next.
  const weekNum = weekNumberFor(weekStartFor(days[0]!, ws))

  const today  = useToday()
  const hour12 = useStore(s => s.localePrefs.hour12)

  // Only ticks for the pane showing today — other panes don't need a live
  // clock for the current-time indicator below, and keep whatever value they
  // mounted with for clockValue's sake. Mirrors DayPane's own guard.
  const showsToday = days.some(d => sameDay(d, today))
  const now = useNow(60_000, showsToday)
  const clockValue = showsToday ? now : today

  const [allDayExpanded, setAllDayExpanded] = useState(false)

  return (
    <>
      {/* Day headers — gutter (week-number badge) + day columns, aligned
          with the grid below. No occurrence dependency, so these render
          from the first commit. */}
      <div className="flex shrink-0 pt-1">
        <div style={{ width: GUTTER }} className="shrink-0 flex items-center justify-center">
          <span className={BADGE_CLASS} aria-label={`Week ${weekNum}`}>{weekNum}</span>
        </div>
        {/* pr-1 = COL_RIGHT_PAD, matching the gap-1 between day buttons. */}
        <div className="flex flex-1 gap-1 pr-1">
          {days.map(d => {
            const isToday = sameDay(d, today)
            return (
              <button
                key={fmtISO(d)}
                type="button"
                onClick={() => onDayClick(d)}
                className={cn(
                  'flex-1 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                  dayHeadClass(d, isToday),
                  isToday ? 'hover-layer focus-visible:ring-weekday-foreground' : 'hover:bg-muted active:bg-accent transition-colors',
                )}
              >
                <DayHeadText date={d} isToday={isToday} />
              </button>
            )
          })}
        </div>
      </div>

      <AllDaySlot columns={days.length} cardsRight={COL_RIGHT_PAD}>
        {filled && (
          <AllDayStrip
            days={days}
            cardsRight={COL_RIGHT_PAD}
            clockValue={clockValue}
            onOpen={onOpen}
            allDayExpanded={allDayExpanded}
            setAllDayExpanded={setAllDayExpanded}
          />
        )}
      </AllDaySlot>

      {/* Scrollable timeline — the scroller, canvas and hour labels are the
          scaffold DayPane shares; what differs is only what's positioned
          against the canvas below. */}
      <TimelineScroller
        paneKey={startKey}
        registerScroller={registerScroller}
        onVerticalScroll={onVerticalScroll}
        getInitialScrollTop={getInitialScrollTop}
        cardsRight={COL_RIGHT_PAD}
        columns={days.length}
      >
        {filled && (
          <LiveWeekDayColumns
            live={live}
            days={days}
            clockValue={clockValue}
            today={today}
            now={now}
            onCreate={onCreate}
            onOpen={onOpen}
            onDayClick={onDayClick}
            hour12={hour12}
          />
        )}
      </TimelineScroller>
    </>
  )
}
