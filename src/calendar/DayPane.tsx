import { useMemo, useState } from 'react'
import { useStore } from '@/store'
import { DAY_HEADING_FORMAT } from './calendarLocale'
import type { Occurrence, EditScope } from '@/types'
import { fmtT, parseDurationDays, dayRange } from '@/model'
import { sameDay } from '@/format'
import { sortOccs } from './occSort'
import { AllDayStrip } from './AllDayStrip'
import { useExpandWithMultiday } from './useExpandWithMultiday'
import { useToday } from '@/hooks'
import { useFilteredOccs } from './useCalendarFilter'
import { useNow } from './useNow'
import { computeColumns } from './computeColumns'
import { TimedBlock } from './TimedBlock'
import { dayHeadClass, DayHeadText } from './DayHead'
import { GUTTER, RIGHT_PAD } from './timelineGeometry'
import { TimelineScroller, HourCells, NowLine } from './timelineScaffold'

interface LiveTimedBlocksProps {
  dvDate: Date
  clockValue: Date
  onOpen: (occ: Occurrence, scope?: EditScope) => void
  hour12: boolean
}

// Owns the occurrence expansion for the timed event blocks. A separate mount
// rather than a hook call in DayPane itself: TimelineScroller has to stay the same
// instance across a live/skeleton toggle (see DayPane's own comment), so the
// occurrence-dependent pieces around it have to live in components that
// mount/unmount independently instead.
function LiveTimedBlocks({ dvDate, clockValue, onOpen, hour12 }: LiveTimedBlocksProps) {
  const items = useStore(s => s.items)
  const roots = useStore(s => s.roots)
  const { from: dvFrom, to: dvTo } = dayRange(dvDate, dvDate)
  const dvOccs = useFilteredOccs(useExpandWithMultiday(items, roots, dvFrom, dvTo))
  const cols = useMemo(
    // Multiday events are the all-day strip's, timed or not.
    () => computeColumns(sortOccs(dvOccs, clockValue).filter(o => !!fmtT(o.time) && (parseDurationDays(o.metadata.duration) ?? 1) < 2)),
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
   * Whether this is the carousel's centre pane. Defaults to `true`, which is
   * what every existing render site (including every test that renders a
   * pane directly) gets: a lone pane not swimming in a carousel is the centre
   * one. DayView passes `i === CENTER_PANE`.
   *
   * A non-live pane is already `inert` (DayView/WeekView), so it's out of the
   * a11y tree and non-interactive either way — dropping its per-hour DOM and
   * occurrence work removes nothing a user or screen reader could reach. It
   * still renders the same day card and header, just with no items and no
   * hour-cell buttons, so the pane looks like its live self at a glance.
   *
   * Driven as a prop on this same component instance, not a `key` — a `key`
   * change would remount TimelineScroller and lose this pane's scroll
   * position (see TimelineScroller's own comment on seeding scroll from the
   * shared offset). The occurrence-dependent pieces (AllDayStrip,
   * LiveTimedBlocks) are mounted only while live, which is what actually
   * skips their expansion work — TimelineScroller itself is always rendered,
   * unconditionally, at the same position in this component's return, so it
   * is never touched by that toggle.
   */
  live?: boolean
}

export default function DayPane(props: Props) {
  const { dateKey, onOpen, onCreate, registerScroller, onVerticalScroll, getInitialScrollTop } = props
  const live = props.live ?? true

  const dvDate = useMemo(() => {
    const [y = NaN, m = NaN, d = NaN] = dateKey.split('-').map(Number)
    return new Date(y, m - 1, d)
  }, [dateKey])
  const days = useMemo(() => [dvDate], [dvDate])

  const today  = useToday()
  const hour12 = useStore(s => s.localePrefs.hour12)

  // Only ticks for the pane showing today — other panes don't need a live
  // clock for the current-time indicator below, and keep whatever value they
  // mounted with for clockValue's sake.
  const isToday = sameDay(dvDate, today)
  const now = useNow(60_000, isToday)
  // The value AllDayStrip/LiveTimedBlocks's sortOccs requires: the live
  // tick for today's pane, otherwise `today`. Safe for sortOccs's own
  // day-granular grouping/ordering in every case except a cross-midnight
  // timed duration in this exact pane's day; painting doesn't inherit that (it
  // uses the true wall clock).
  const clockValue = isToday ? now : today

  const [allDayExpanded, setAllDayExpanded] = useState(false)

  return (
    <>
      {/* Day header — no occurrence dependency, so unconditional. */}
      <div className="flex shrink-0 pt-1">
        <div style={{ width: GUTTER }} className="shrink-0" />
        <div className="flex-1 min-w-0" style={{ marginRight: RIGHT_PAD }}>
          <h2 aria-label={DAY_HEADING_FORMAT.format(dvDate)} className={dayHeadClass(dvDate, isToday)}>
            <DayHeadText date={dvDate} isToday={isToday} />
          </h2>
        </div>
      </div>

      {live && (
        <AllDayStrip
          days={days}
          cardsRight={RIGHT_PAD}
          clockValue={clockValue}
          onOpen={onOpen}
          allDayExpanded={allDayExpanded}
          setAllDayExpanded={setAllDayExpanded}
        />
      )}

      {/* Scrollable timeline — the scroller, canvas and hour labels are the
          scaffold WeekPane shares; what differs is only what's positioned
          against the canvas below. */}
      <TimelineScroller
        paneKey={dateKey}
        registerScroller={registerScroller}
        onVerticalScroll={onVerticalScroll}
        getInitialScrollTop={getInitialScrollTop}
        hour12={hour12}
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

        {/* Timed event blocks, live pane only — a skeleton pane renders none
            (see LiveTimedBlocks's comment on why this is a separate mount
            rather than a conditional inside it). Same gutter/right-pad inset
            as the hour cells above, so TimedBlock's column geometry is
            relative to this container rather than the whole pane.
            pointer-events-none so empty timeline space still click-creates
            through to the hour-cell button beneath; TimedBlock opts itself
            back in with pointer-events-auto. */}
        {live && (
          <div className="absolute inset-y-0 pointer-events-none" style={{ left: GUTTER, right: RIGHT_PAD }}>
            <LiveTimedBlocks dvDate={dvDate} clockValue={clockValue} onOpen={onOpen} hour12={hour12} />
          </div>
        )}
      </TimelineScroller>
    </>
  )
}
