import type { Occurrence, EditScope } from '@/types'
import { fmtISO } from '@/model'
import { addDays } from '@/format'
import WeekPane from './WeekPane'
import { useCarousel } from './useCarousel'
import { useCarouselPreview } from './useCarouselPreview'
import { PANE_COUNT } from './snapCarousel'
import { calendarView, setWeekPreview } from './viewState'
import { useTimelineScrollSync } from './useTimelineScrollSync'
import { HourGutter } from './timelineScaffold'
import { useWeekSpan } from './useWeekSpan'

const CENTER_PANE = Math.floor(PANE_COUNT / 2)

interface Props {
  /** The selected day — see useWeekSpan for which days are shown around it. */
  date: Date
  onOpen: (occ: Occurrence, scope?: EditScope) => void
  /** Called with the first day of the page swiped to. */
  onNavigateWeek?: (startKey: string) => void
  onDayClick: (date: Date) => void
  /** Called when the user clicks empty timeline space to start a new event at that time. */
  onCreate?: (date: Date, time: string, duration: string) => void
}

// ── WeekView ──────────────────────────────────────────────────
// A horizontal carousel of PANE_COUNT pages — a week each, or three days on a
// phone (see useWeekSpan) — centered on the current one. See
// DayView's header comment for the full seam explanation (Embla mechanics,
// vertical scroll-sync via useTimelineScrollSync). `date` may be any day
// on the page; the carousel keys off the page's first day.
export default function WeekView({ date, onOpen, onNavigateWeek, onDayClick, onCreate }: Props) {
  const { dayCount, startFor } = useWeekSpan()
  const start = startFor(date)

  const { onPreview, onRecentered } = useCarouselPreview({
    get: () => calendarView.getState().weekPreview,
    set: setWeekPreview,
  })

  const { emblaRef, paneKeys } = useCarousel({
    unitKey: fmtISO(start),
    paneCount: PANE_COUNT,
    unitAt: offset => fmtISO(addDays(start, offset * dayCount)),
    onCommit: key => onNavigateWeek?.(key),
    onPreview,
    onRecentered,
  })

  // Vertical scroll position syncs across weeks (scroll to 6pm, swipe, still
  // at 6pm) — see useTimelineScrollSync.
  const { registerScroller, handleVerticalScroll, getInitialScrollTop, getScroller } = useTimelineScrollSync()

  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      <div ref={emblaRef} className="flex-1 overflow-hidden touch-pan-y">
        <div className="flex h-full">
          {paneKeys.map((key, i) => (
            <div
              key={key}
              className="flex-[0_0_100%] min-w-0 min-h-0 overflow-hidden flex flex-col"
              inert={i === CENTER_PANE ? undefined : true}
            >
              <WeekPane
                startKey={key}
                dayCount={dayCount}
                onOpen={onOpen}
                onCreate={onCreate}
                onDayClick={onDayClick}
                registerScroller={registerScroller}
                onVerticalScroll={handleVerticalScroll}
                getInitialScrollTop={getInitialScrollTop}
                live={i === CENTER_PANE}
              />
            </div>
          ))}
        </div>
      </div>
      <HourGutter
        paneKey={fmtISO(start)}
        getScroller={getScroller}
        registerScroller={registerScroller}
        getInitialScrollTop={getInitialScrollTop}
      />
    </div>
  )
}
