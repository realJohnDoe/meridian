import { useMemo, useState } from 'react'
import { startOfDay } from 'date-fns'
import { useStore } from '@/store'
import { cn } from '@/lib/cn'
import { DAY_HEADING_FORMAT } from './calendarLocale'
import type { Occurrence, EditScope } from '@/types'
import { shownAs, type OccPainter } from '@/occView'
import { multidayDisplayTitle, fmtT, parseDateString, parseDurationDays, dayRange } from '@/model'
import { sameDay, addDays, fmtMeanwhile } from '@/format'
import { sortOccs, isDimmed } from './occSort'
import { OccurrencePill } from './OccurrencePill'
import { AllDayOverflowToggle, ALL_DAY_THRESHOLD } from './AllDayOverflowToggle'
import { useExpandWithMultiday } from './useExpandWithMultiday'
import { useToday, useOccPainter, useReadyAfterMount } from '@/hooks'
import { useFilteredOccs } from './useCalendarFilter'
import { useNow } from './useNow'
import { computeColumns } from './computeColumns'
import { TimedBlock } from './TimedBlock'
import { dayHeadClass, DayHeadText } from './DayHead'
import { GUTTER, RIGHT_PAD } from './timelineGeometry'
import { TimelineScroller, AllDaySlot, HourCells, NowLine } from './timelineScaffold'

// ── Sub-components ────────────────────────────────────────────

// painter.hue(o)/isDimmed(o) here intentionally keep occState's default (true
// wall clock), not the pane's clockValue — clockValue freezes at `today`
// midnight for non-today panes (see clockValue's own comment below), which
// would misclassify a cross-midnight timed duration in this pane's own day.
// sortOccs (below) has no such fallback available since it runs inside a
// memo, so it accepts that rare imprecision; painting doesn't need to.
function renderAllDayItem(
  o: Occurrence,
  i: number,
  dvMidnight: Date,
  onOpen: (o: Occurrence) => void,
  painter: OccPainter,
) {
  const days = parseDurationDays(o.metadata.duration) ?? 1
  const startD = parseDateString(o.date)
  const endD = startD && days > 1 ? addDays(startD, days - 1) : startD
  return (
    <OccurrencePill
      key={`${o.entryKey}-${o.date}-${i}`}
      entryKey={o.entryKey}
      hue={painter.hue(o)}
      dimmed={isDimmed(o)}
      done={o.metadata.done}
      title={multidayDisplayTitle(o, dvMidnight) ?? shownAs(o).title}
      note={fmtMeanwhile(shownAs(o).meanwhile)}
      occId={o.id}
      onClick={() => onOpen(o)}
      continuesLeft={!!startD && startD < dvMidnight}
      continuesRight={!!endD && endD > dvMidnight}
      className="w-full px-0.5 sm:px-1.5 py-0.5 text-xs mb-0.5 min-h-6"
    />
  )
}

interface LiveAllDayStripProps {
  dvDate: Date
  dvMidnight: Date
  clockValue: Date
  onOpen: (occ: Occurrence, scope?: EditScope) => void
}

// The all-day/multiday strip: a GUTTER column (matching the timeline gutter
// below) holding the expand/collapse chevron, plus its part of the day card.
// Owns the occurrence expansion for it — only mounted for a filled pane (see
// DayPane), so an unfilled one never pays for it: the only way to genuinely
// skip a hook's work is to not mount the component that calls it.
function LiveAllDayStrip({ dvDate, dvMidnight, clockValue, onOpen }: LiveAllDayStripProps) {
  const painter = useOccPainter()
  const items = useStore(s => s.items)
  const roots = useStore(s => s.roots)
  const { from: dvFrom, to: dvTo } = dayRange(dvDate, dvDate)
  const dvOccs = useFilteredOccs(useExpandWithMultiday(items, roots, dvFrom, dvTo))
  const allDay = useMemo(
    () => sortOccs(dvOccs, clockValue).filter(o => !fmtT(o.time)),
    [dvOccs, clockValue],
  )
  const [expanded, setExpanded] = useState(false)
  // Once there is more than fits, the last row goes to the "+N" label.
  const shownCount = allDay.length > ALL_DAY_THRESHOLD ? ALL_DAY_THRESHOLD - 1 : allDay.length
  const hiddenCount = allDay.length - shownCount

  return (
    <div className={cn('flex min-h-15 bg-background', expanded && hiddenCount > 0 && 'pb-1')}>
      <div style={{ width: GUTTER }} className="self-start h-15 shrink-0 flex flex-col items-center justify-end pb-1">
        <AllDayOverflowToggle
          hiddenCount={hiddenCount}
          expanded={expanded}
          onToggle={() => setExpanded(v => !v)}
          className="h-6 w-full p-0"
        />
      </div>
      <div className={cn('flex-1 min-w-0 bg-day-sheet px-0.5 py-1', expanded && 'rounded-b-sm')} style={{ marginRight: RIGHT_PAD }}>
        {allDay.slice(0, shownCount).map((o, i) => renderAllDayItem(o, i, dvMidnight, onOpen, painter))}

        {hiddenCount > 0 && !expanded && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="h-6 flex items-center text-xs text-muted-foreground hover:text-secondary-foreground active:opacity-70"
          >
            +{hiddenCount}
          </button>
        )}

        {/* Animated overflow */}
        {hiddenCount > 0 && (
          <div className={cn('dv-adoverflow', expanded && 'open')}>
            <div>
              {allDay.slice(shownCount).map((o, i) =>
                renderAllDayItem(o, shownCount + i, dvMidnight, onOpen, painter)
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

interface LiveTimedBlocksProps {
  dvDate: Date
  clockValue: Date
  onOpen: (occ: Occurrence, scope?: EditScope) => void
  hour12: boolean
}

// Owns the occurrence expansion for the timed event blocks — see
// LiveAllDayStrip's comment for why this is a separate mount rather than a
// shared hook call in DayPane itself: TimelineScroller has to stay the same
// instance across a unfilled/filled toggle (see DayPane's own comment), so the
// occurrence-dependent pieces around it have to live in components that
// mount/unmount independently instead.
function LiveTimedBlocks({ dvDate, clockValue, onOpen, hour12 }: LiveTimedBlocksProps) {
  const items = useStore(s => s.items)
  const roots = useStore(s => s.roots)
  const { from: dvFrom, to: dvTo } = dayRange(dvDate, dvDate)
  const dvOccs = useFilteredOccs(useExpandWithMultiday(items, roots, dvFrom, dvTo))
  const cols = useMemo(
    () => computeColumns(sortOccs(dvOccs, clockValue).filter(o => !!fmtT(o.time))),
    [dvOccs, clockValue],
  )
  return (
    <>
      {cols.flat().map(({ occ, dh, colIndex, totalCols }) => (
        <TimedBlock
          key={occ.id}
          o={occ}
          dh={dh}
          colIndex={colIndex}
          totalCols={totalCols}
          hour12={hour12}
          onOpen={onOpen}
        />
      ))}
    </>
  )
}

// ── DayPane ───────────────────────────────────────────────────
// One pane of the day carousel — self-contained so React can key panes by
// date string and preserve/discard instances independently as the carousel
// scrolls, mirroring MonthGrid. Owns its own store subscriptions so an
// unrelated store touch only re-renders the panes that actually read the
// changed data, and its own vertical scroller — see DayView for how scroll
// position is mirrored across panes so it carries over a swipe.
interface Props {
  dateKey: string // YYYY-MM-DD
  onOpen: (occ: Occurrence, scope?: EditScope) => void
  /** Called when the user clicks empty timeline space to start a new event at that time. */
  onCreate?: (date: Date, time: string, duration: string) => void
  registerScroller: (key: string, el: HTMLDivElement | null) => void
  onVerticalScroll: (key: string, scrollTop: number) => void
  getInitialScrollTop: () => number
  /**
   * Whether this is the carousel's centre pane (default `true`). Another pane
   * is `inert`, so it gets no hour-cell buttons, and fills in its entries one
   * render after mounting (useReadyAfterMount). A prop, not a `key`: a remount
   * would lose TimelineScroller's scroll position.
   */
  live?: boolean
}

export default function DayPane(props: Props) {
  const { dateKey, onOpen, onCreate, registerScroller, onVerticalScroll, getInitialScrollTop } = props
  const live = props.live ?? true
  // An off-centre pane fills in just after it mounts, as MonthGrid's do.
  const ready = useReadyAfterMount()
  const filled = live || ready

  const dvDate = useMemo(() => {
    const [y = NaN, m = NaN, d = NaN] = dateKey.split('-').map(Number)
    return new Date(y, m - 1, d)
  }, [dateKey])

  const today  = useToday()
  const hour12 = useStore(s => s.localePrefs.hour12)

  // Only ticks for the pane showing today — other panes don't need a live
  // clock for the current-time indicator below, and keep whatever value they
  // mounted with for clockValue's sake.
  const isToday = sameDay(dvDate, today)
  const now = useNow(60_000, isToday)
  // The value LiveAllDayStrip/LiveTimedBlocks's sortOccs requires: the live
  // tick for today's pane, otherwise `today`. Safe for sortOccs's own
  // day-granular grouping/ordering in every case except a cross-midnight
  // timed duration in this exact pane's day — see renderAllDayItem's comment
  // for why painting doesn't inherit this same imprecision (it keeps using
  // the true wall clock instead).
  const clockValue = isToday ? now : today

  const dvMidnight = startOfDay(dvDate)

  return (
    <>
      {/* The day card's head. No occurrence dependency, so it renders from the
          first commit. */}
      <div className="shrink-0 pt-1" style={{ marginLeft: GUTTER, marginRight: RIGHT_PAD }}>
        <h2 aria-label={DAY_HEADING_FORMAT.format(dvDate)} className={dayHeadClass(dvDate, isToday)}>
          <DayHeadText date={dvDate} isToday={isToday} />
        </h2>
      </div>

      <AllDaySlot columns={1} cardsRight={RIGHT_PAD}>
        {filled && <LiveAllDayStrip dvDate={dvDate} dvMidnight={dvMidnight} clockValue={clockValue} onOpen={onOpen} />}
      </AllDaySlot>

      {/* Scrollable timeline — the scroller, canvas and hour labels are the
          scaffold WeekPane shares; what differs is only what's positioned
          against the canvas below. */}
      <TimelineScroller
        paneKey={dateKey}
        registerScroller={registerScroller}
        onVerticalScroll={onVerticalScroll}
        getInitialScrollTop={getInitialScrollTop}
        cardsRight={RIGHT_PAD}
        columns={1}
      >
        {/* Hour cells: a single column spanning the card — unlike WeekPane,
            which repeats this once per day column. */}
        {live && (
          <div className="absolute inset-y-0" style={{ left: GUTTER, right: RIGHT_PAD }}>
            <HourCells
              date={dvDate}
              hour12={hour12}
              onCreate={onCreate}
              hourAriaLabel={t => `Create event at ${t}`}
            />
          </div>
        )}

        {/* Current-time indicator. Hung off the canvas rather than the
            hour-cell container above, so it keeps running the extra RIGHT_PAD
            to the pane's edge (left={GUTTER}, right 0) — WeekPane's is scoped
            to one day column instead and takes the default full span. Cheap
            regardless of `live` (a single div whose geometry doesn't depend
            on occurrence data), so it stays on in both states. */}
        {isToday && <NowLine now={now} left={GUTTER} />}

        {/* Timed event blocks — an unfilled pane renders none
            (see LiveTimedBlocks's comment on why this is a separate mount
            rather than a conditional inside it). Same gutter/right-pad inset
            as the hour cells above, so TimedBlock's column geometry is
            relative to this container rather than the whole pane.
            pointer-events-none so empty timeline space still click-creates
            through to the hour-cell button beneath; TimedBlock opts itself
            back in with pointer-events-auto. */}
        {filled && (
          <div className="absolute inset-y-0 pointer-events-none" style={{ left: GUTTER, right: RIGHT_PAD }}>
            <LiveTimedBlocks dvDate={dvDate} clockValue={clockValue} onOpen={onOpen} hour12={hour12} />
          </div>
        )}
      </TimelineScroller>
    </>
  )
}
