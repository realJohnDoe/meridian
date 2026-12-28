import { useMemo, type Dispatch, type SetStateAction } from 'react'
import { differenceInCalendarDays } from 'date-fns'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useStore } from '@/store'
import { cn } from '@/lib/cn'
import type { Occurrence, EditScope } from '@/types'
import { fmtT, fmtISO, parseDurationDays, dayRange, multidayDisplayTitle } from '@/model'
import { fmtMeanwhile } from '@/format'
import { shownAs } from '@/occView'
import { useOccPainter } from '@/hooks'
import { IconButton } from '@/components/primitives/icon-button'
import { sortOccs, isDimmed } from './occSort'
import { OccurrencePill } from './OccurrencePill'
import { useExpandWithMultiday } from './useExpandWithMultiday'
import { useFilteredOccs } from './useCalendarFilter'
import { computeMultidayLanes, compactRowLanes } from './computeMultidayLanes'
import { GUTTER, ALLDAY_ROW_H } from './timelineGeometry'
import { ColumnCards } from './timelineScaffold'

// Rows visible before the rest folds behind the chevron; once a day has more,
// a "+N" label takes its last visible slot.
const ALL_DAY_THRESHOLD = 3

// Fixed row height for the strip's bars/pills — unlike MonthGrid's rowH
// (measured via ResizeObserver), the strip doesn't need to line up with
// anything else on the page, so a literal pixel height (ALLDAY_ROW_H) does.

interface AllDayStripProps {
  days: Date[]
  /** px between the day cards and the pane's right edge. */
  cardsRight: number
  clockValue: Date
  onOpen: (occ: Occurrence, scope?: EditScope) => void
  allDayExpanded: boolean
  setAllDayExpanded: Dispatch<SetStateAction<boolean>>
}

// The all-day/multiday strip of the day and week views, occurrence expansion
// included — only mounted for a live pane (see DayPane's `live` comment), so a
// skeleton pane never pays for it. Absent when there's nothing to show.
export function AllDayStrip({ days, cardsRight, clockValue, onOpen, allDayExpanded, setAllDayExpanded }: AllDayStripProps) {
  const painter = useOccPainter()
  const items = useStore(s => s.items)
  const roots = useStore(s => s.roots)
  const { from, to } = dayRange(days[0]!, days.at(-1)!)
  const wOccs = useFilteredOccs(useExpandWithMultiday(items, roots, from, to))

  // Multiday roots (deduped, earliest occurrence kept) — independent of the
  // clock, so kept out of the clockValue-dependent memo below to avoid
  // recomputing bar lanes on every minute tick.
  const multidayRoots = useMemo(() => {
    const rootsById = new Map<string, Occurrence>()
    for (const o of wOccs) {
      if ((parseDurationDays(o.metadata.duration) ?? 1) < 2) continue
      const existing = rootsById.get(o.id)
      if (!existing || (o.metadata.jsTime?.getTime() ?? 0) < (existing.metadata.jsTime?.getTime() ?? 0)) {
        rootsById.set(o.id, o)
      }
    }
    return [...rootsById.values()]
  }, [wOccs])

  // Untimed single-day occurrences, bucketed per day — these go in the
  // all-day strip below whatever bars cover that day. Timed single-day
  // occurrences belong to the pane's hour timeline, not to
  // this component — the two never share a hook call, only the same
  // underlying window (cache-shared via useExpandWithMultiday).
  const untimedByDay = useMemo(() => {
    const untimedMap = new Map<string, Occurrence[]>()
    for (const o of wOccs) {
      if ((parseDurationDays(o.metadata.duration) ?? 1) >= 2) continue
      if (!o.metadata.jsTime) continue
      if (fmtT(o.time)) continue
      const key = fmtISO(o.metadata.jsTime)
      const arr = untimedMap.get(key)
      if (arr) arr.push(o); else untimedMap.set(key, [o])
    }
    const untimedByDay = new Map<string, Occurrence[]>()
    for (const [k, arr] of untimedMap) untimedByDay.set(k, sortOccs(arr, clockValue))
    return untimedByDay
  }, [wOccs, clockValue])

  // All-day strip bar layout — one row spanning the whole page (unlike
  // MonthGrid, which repeats this per week-row of a month). No lane cap: a
  // multiday event is never dropped, only folded behind the chevron.
  const bars = useMemo(() => {
    const rowStart = days[0]!
    const rowEnd = days.at(-1)!
    const rawLanes = computeMultidayLanes(multidayRoots).filter(l => l.startD <= rowEnd && l.endD >= rowStart)
    const laneMap = compactRowLanes(rawLanes.map(l => l.lane))
    return rawLanes.map(l => ({
      ...l,
      lane: laneMap.get(l.lane)!,
      startCol: Math.max(0, differenceInCalendarDays(l.startD, rowStart)),
      endCol: Math.min(days.length - 1, differenceInCalendarDays(l.endD, rowStart)),
      continuesLeft: l.startD < rowStart,
      continuesRight: l.endD > rowEnd,
    }))
  }, [multidayRoots, days])

  const hasAllDayContent = bars.length > 0 || untimedByDay.size > 0

  // Splits the strip's bars/pills into an always-visible portion (the first
  // ALL_DAY_THRESHOLD rows) and an overflow portion folded behind the gutter's
  // expand/collapse chevron. Bars are never capped per-day (a spanning bar's
  // lane is shared by every day it covers), but once a day's own pills would
  // push it past ALL_DAY_THRESHOLD rows — or a bar overflows onto it — its
  // last visible slot is reserved for a "+N" label instead of an item
  // (labelByDay), mirroring CalCell's reserved slot in MonthGrid.
  const {
    visibleBars, overflowBars,
    visiblePillsByDay, overflowPillsByDay,
    labelByDay,
    hiddenCount,
  } = useMemo(() => {
    const visibleBars: ((typeof bars)[number] & { row: number })[] = []
    const overflowBars: ((typeof bars)[number] & { row: number })[] = []
    for (const b of bars) {
      if (b.lane < ALL_DAY_THRESHOLD) visibleBars.push({ ...b, row: b.lane })
      else overflowBars.push({ ...b, row: b.lane - ALL_DAY_THRESHOLD })
    }

    // Pills start right after the lanes THIS day's own bars actually occupy
    // (mirrors MonthGrid's dayLaneCount), not the week's global lane count —
    // a day with no bar over it (or a bar only in a lower lane) reclaims the
    // blank rows above instead of leaving them empty while the pill is
    // pushed below every lane used anywhere in the week. Once that leaves
    // room for fewer than ALL_DAY_THRESHOLD items — or a bar overflows onto
    // this day — the day's last visible slot is reserved for a "+N" label
    // instead of an item (labelByDay), mirroring CalCell's reserved slot in
    // MonthGrid.
    const visiblePillsByDay = new Map<string, { o: Occurrence; row: number }[]>()
    const overflowPillsByDay = new Map<string, { o: Occurrence; row: number }[]>()
    const labelByDay = new Map<string, { row: number; hidden: number }>()
    let hiddenPillCount = 0

    days.forEach((d, col) => {
      const key = fmtISO(d)
      const dayPills = untimedByDay.get(key) ?? []
      const dayBars = bars.filter(b => b.startCol <= col && col <= b.endCol)
      const visRowStart = dayBars.reduce((max, b) => b.lane < ALL_DAY_THRESHOLD ? Math.max(max, b.lane + 1) : max, 0)
      const ovfRowStart = dayBars.reduce((max, b) => b.lane >= ALL_DAY_THRESHOLD ? Math.max(max, b.lane - ALL_DAY_THRESHOLD + 1) : max, 0)
      const barOverflowForDay = dayBars.filter(b => b.lane >= ALL_DAY_THRESHOLD).length

      const pillCapacity = Math.max(0, ALL_DAY_THRESHOLD - visRowStart)
      const overflowing = dayPills.length > pillCapacity || barOverflowForDay > 0
      const shown = overflowing ? Math.max(0, pillCapacity - 1) : dayPills.length

      if (shown > 0) {
        visiblePillsByDay.set(key, dayPills.slice(0, shown).map((o, i) => ({ o, row: visRowStart + i })))
      }
      if (dayPills.length > shown) {
        overflowPillsByDay.set(key, dayPills.slice(shown).map((o, i) => ({ o, row: ovfRowStart + i })))
        hiddenPillCount += dayPills.length - shown
      }
      const hiddenForDay = (dayPills.length - shown) + barOverflowForDay
      if (hiddenForDay > 0) labelByDay.set(key, { row: visRowStart + shown, hidden: hiddenForDay })
    })

    return {
      visibleBars, overflowBars, visiblePillsByDay, overflowPillsByDay, labelByDay,
      hiddenCount: overflowBars.length + hiddenPillCount,
    }
  }, [bars, untimedByDay, days])

  if (!hasAllDayContent) return null

  const gridStyle = { gridAutoRows: ALLDAY_ROW_H, gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }

  // Chevrons show at every viewport width here, unlike MonthGrid's bars
  // (which hide them below `sm:`). A month cell is a fixed 1/7 width no
  // matter the span, and its bar competes with the day's own chips for a few
  // lines of text; a week bar is the only thing in its lane and usually
  // spans several columns. Even the narrowest case — a bar clipped to a
  // single column, e.g. a Sun→Fri event seen from the week it starts in —
  // carries at most one chevron (a bar continuing past *both* edges by
  // definition covers every column), so the reserve costs 16px on one side
  // of that column, where the title truncates regardless.

  // One column is one day, so it can say which day of the event it is.
  const titleOf = (o: Occurrence) =>
    (days.length === 1 ? multidayDisplayTitle(o, days[0]!) : undefined) ?? shownAs(o).title

  const renderBar = (b: (typeof bars)[number] & { row: number }) => {
    const dayEndOcc = { ...b.occ, metadata: { ...b.occ.metadata, jsTime: b.endD } }
    return (
      <OccurrencePill
        key={b.occ.id}
        style={{ gridColumn: `${b.startCol + 1} / span ${b.endCol - b.startCol + 1}`, gridRow: b.row + 1 }}
        entryKey={b.occ.entryKey}
        hue={painter.hue(dayEndOcc)}
        dimmed={isDimmed(dayEndOcc)}
        done={dayEndOcc.metadata.done}
        title={titleOf(b.occ)}
        note={fmtMeanwhile(shownAs(b.occ).meanwhile)}
        occId={b.occ.id}
        onClick={() => onOpen(b.occ)}
        continuesLeft={b.continuesLeft}
        continuesRight={b.continuesRight}
        className="mx-0.5 px-1.5 text-xs min-h-6"
      />
    )
  }

  const renderPill = (o: Occurrence, col: number, row: number) => (
    <OccurrencePill
      key={`${o.entryKey}-${o.date}`}
      style={{ gridColumn: col + 1, gridRow: row + 1 }}
      entryKey={o.entryKey}
      hue={painter.hue(o)}
      dimmed={isDimmed(o)}
      done={o.metadata.done}
      title={shownAs(o).title}
      note={fmtMeanwhile(shownAs(o).meanwhile)}
      occId={o.id}
      onClick={() => onOpen(o)}
      className="mx-0.5 px-1.5 text-xs min-h-6"
    />
  )

  return (
    // All-day / multiday strip — gutter (expand/collapse chevron,
    // bottom-aligned so it sits right above the border into the hourly
    // grid, matching the hour-label gutter's width) + a grid of
    // one column per day holding both the spanning bars and each day's own untimed pills. A
    // day's pills start right after the lanes its own bars occupy (see
    // the visiblePillsByDay/overflowPillsByDay memo above), so the two
    // never share a cell regardless of container overflow — no
    // absolute-positioned overlay needed (unlike MonthGrid, whose bars
    // overlay a separately-measured cell grid). Rows at/beyond
    // ALL_DAY_THRESHOLD are split into a second grid and folded behind
    // the chevron in the gutter. Each day with
    // its own hidden items additionally gets a "+N" label in its own
    // column (labelByDay), which also expands the strip.
    <div className="flex shrink-0 relative z-10">
      <div style={{ width: GUTTER }} className="shrink-0 flex flex-col justify-end pb-1">
        {hiddenCount > 0 && (
          <IconButton
            variant="plain"
            hit="pad"
            label={allDayExpanded ? 'Show fewer events' : 'Show more events'}
            className="h-6 w-full p-0 shrink-0 text-muted-foreground hover:text-secondary-foreground"
            onClick={() => setAllDayExpanded(v => !v)}
          >
            {allDayExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </IconButton>
        )}
      </div>
      {/* The grid's columns share their edges with the header above and the
          hourly grid below. */}
      <div className="flex-1 min-w-0" style={{ marginRight: cardsRight }}>
        <div className="relative py-1">
        <ColumnCards count={days.length} className="bg-day-sheet" />
        <div className="relative grid gap-x-1 gap-y-0.5" style={gridStyle}>
          {visibleBars.map(renderBar)}
          {days.map((d, col) =>
            (visiblePillsByDay.get(fmtISO(d)) ?? []).map(p => renderPill(p.o, col, p.row)),
          )}
          {days.map((d, col) => {
            const key = fmtISO(d)
            const label = labelByDay.get(key)
            if (!label) return null
            if (allDayExpanded) {
              // Backfill the label's own cell with the first hidden pill
              // instead of leaving it blank once the "+N" button
              // disappears — keeps the day's stack contiguous instead of
              // opening a gap where the label used to sit. A day whose
              // overflow is bar-only (no hidden pill to promote — a
              // spanning bar can't be squeezed into one day's column)
              // just leaves the cell empty, same as before.
              const first = overflowPillsByDay.get(key)?.[0]
              return first ? renderPill(first.o, col, label.row) : null
            }
            return (
              <button
                key={`ovf-${key}`}
                type="button"
                onClick={() => setAllDayExpanded(true)}
                style={{ gridColumn: col + 1, gridRow: label.row + 1 }}
                className="text-2xs text-muted-foreground hover:text-secondary-foreground active:opacity-70 text-left px-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                +{label.hidden}
              </button>
            )
          })}
        </div>

        {hiddenCount > 0 && (
          <div className={cn('dv-adoverflow relative', allDayExpanded && 'open')}>
            <div className="grid gap-x-1 gap-y-0.5 mt-0.5" style={gridStyle}>
              {overflowBars.map(renderBar)}
              {days.map((d, col) => {
                const key = fmtISO(d)
                const list = overflowPillsByDay.get(key) ?? []
                // The label's cell above already took the first item
                // once expanded (see the backfill above) — drop it here
                // too and shift the rest up a row so this grid starts
                // flush instead of repeating a leading blank row.
                const rest = allDayExpanded && labelByDay.has(key)
                  ? list.slice(1).map(p => ({ ...p, row: p.row - 1 }))
                  : list
                return rest.map(p => renderPill(p.o, col, p.row))
              })}
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  )
}
