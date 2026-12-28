import { useCallback, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { useStore } from '@/store'
import { cn } from '@/lib/cn'
import { occRadius } from '@/components/primitives/occurrence-variants'
import {
  HOURS, HP, GUTTER, TOP_PAD, BOTTOM_PAD, DEFAULT_CREATE_DURATION,
  formatHourBoundary, formatHourLabel, snapCreateTime,
} from './timelineGeometry'

// The React scaffold DayPane and WeekPane share, in the same relationship
// timelineGeometry.ts already has to both: the *scale* lives there, the
// *chrome drawn at that scale* lives here. Separate pieces, deliberately not one:
//
//   TimelineScroller — the scroller and the full-height canvas.
//     Exactly one per pane, identical in both.
//   HourGutter       — the hour labels. One per carousel, outside the panes.
//   AllDaySlot       — the fixed space between a pane's header and timeline.
//   HourCells        — one column's worth of click-to-create hour buttons.
//     One per pane in the day view; one per day column in the week view.
//   ColumnCards      — the day cards behind a pane's columns.
//   NowLine          — the current-time indicator, positioned by the caller's
//     own container.
//
// The split is by *arity*, which is what actually differs between the panes: a
// day view is one timeline column, a week view is several. Passing an `isWeek`
// flag to a single component would be the wrong seam — the week view needs the
// column contents repeated inside its own flex row, not a variant of them.
//
// What is NOT here, on purpose: the contents of the two all-day strips. They are genuinely
// different components (WeekPane packs multiday bars into lanes across several
// columns; DayPane keeps a fixed two-row Google-Calendar-style strip that
// doubles as the view's header) and share only the AllDayOverflowToggle they
// already both import.

interface TimelineScrollerProps {
  /** The carousel's key for this pane (a date or week-start string) — what the scroll-sync layer registers it under. */
  paneKey: string
  registerScroller: (key: string, el: HTMLDivElement | null) => void
  onVerticalScroll: (key: string, scrollTop: number) => void
  getInitialScrollTop: () => number
  /** px between the day cards and the pane's right edge. */
  cardsRight: number
  /** One day card per column. */
  columns: number
  /** The pane's own timeline body, positioned against the canvas this renders. */
  children: ReactNode
}

/**
 * A pane's vertical timeline scroller: the scroll container and the
 * HOURS-tall canvas every timed thing positions against. The pane fills the rest via `children`,
 * which land inside the canvas (a positioning context), so they can position
 * absolutely against it exactly as they did when the pane owned this markup.
 */
export function TimelineScroller({
  paneKey, registerScroller, onVerticalScroll, getInitialScrollTop, cardsRight, columns, children,
}: TimelineScrollerProps) {
  const scRef = useRef<HTMLDivElement | null>(null)
  const setScrollerRef = useCallback((el: HTMLDivElement | null) => {
    scRef.current = el
    registerScroller(paneKey, el)
  }, [paneKey, registerScroller])

  // Seeds this pane's scroll position from the carousel's shared vertical
  // offset (7am by default, or wherever the user last scrolled) instead of
  // always resetting to 7am — this is what makes the position carry across a
  // swipe: a pane sliding in from off-screen already starts here, and a pane
  // reused via keyed reconciliation just keeps its own scrollTop untouched.
  // Runs before paint so there's no visible jump, replacing the old fixed
  // 50ms-then-scrollTo timer (which only ever ran once per date, always
  // resetting to 7am — the deliberate behaviour change there is that scroll
  // position now persists across day/week navigation instead).
  // Mount-only: the pane's scroll position is then owned by the user/the
  // cross-pane mirror in DayView/WeekView, not by getInitialScrollTop changing
  // later. Held in a ref rather than declared via an exhaustive-deps
  // suppression — useRef keeps the mount-time value and nothing else, which is
  // the same semantics, and it keeps this component eligible for the React
  // Compiler (a single react-hooks suppression anywhere in a component opts
  // the whole component out of compilation).
  const getInitialScrollTopRef = useRef(getInitialScrollTop)
  useLayoutEffect(() => {
    const el = scRef.current
    if (!el) return
    el.scrollTop = getInitialScrollTopRef.current()
  }, [])

  return (
    <div className="flex-1 min-h-0 flex flex-col relative">
      {/* Softens an entry cut off under the all-day strip; over an empty card it is invisible. */}
      <div className="absolute top-0 h-4 z-10 pointer-events-none" style={{ left: GUTTER, right: cardsRight }}>
        <ColumnCards count={columns} className="bg-linear-to-b from-day-sheet to-transparent" />
      </div>
      {/* pb-5 (20px) matches the search-bar gradient height so the 24:00
          boundary can scroll clear of the overlaid fade. */}
      <div
        className="flex-1 overflow-y-auto [-webkit-overflow-scrolling:touch] relative pb-5"
        ref={setScrollerRef}
        onScroll={e => onVerticalScroll(paneKey, e.currentTarget.scrollTop)}
      >
      <div className="relative" style={{ height: HOURS * HP + TOP_PAD + BOTTOM_PAD }}>
        <div className="absolute inset-y-0" style={{ left: GUTTER, right: cardsRight }}>
          <ColumnCards count={columns} className="rounded-b-sm bg-day-sheet" />
        </div>

        {children}
      </div>
      </div>
    </div>
  )
}

/**
 * Two rows of all-day entries, reserved whether used or not, so every pane's
 * timeline starts at the same height. The strip in `children` fills it
 * (`min-h-15`); expanded, it grows out of the slot and over the timeline. Keep
 * its controls inside the slot: HourGutter paints over the column below it.
 */
export function AllDaySlot({ columns, cardsRight, children }: { columns: number; cardsRight: number; children: ReactNode }) {
  return (
    <div className="relative shrink-0 h-15 z-20">
      <div className="absolute inset-y-0" style={{ left: GUTTER, right: cardsRight }}>
        <ColumnCards count={columns} className="bg-day-sheet" />
      </div>
      <div className="absolute inset-x-0 top-0">{children}</div>
    </div>
  )
}

// The gutter's key among the synced scrollers; pane keys are dates.
const GUTTER_KEY = 'gutter'

interface HourGutterProps {
  /** The centre pane's key — the gutter lines up with its scroller. */
  paneKey: string
  getScroller: (key: string) => HTMLDivElement | undefined
  registerScroller: (key: string, el: HTMLDivElement | null) => void
  getInitialScrollTop: () => number
}

/**
 * The 0:00…24:00 hour-boundary labels, held still while the panes swipe
 * underneath. It lies over the carousel's left GUTTER px, spans the centre
 * pane's scroller, and is registered as one more synced scroller so it follows
 * the vertical position. Opaque so that sliding cards pass under it, and below
 * the now-line's z-index so that the line's dot still overhangs it.
 */
export function HourGutter({ paneKey, getScroller, registerScroller, getInitialScrollTop }: HourGutterProps) {
  const hour12 = useStore(s => s.localePrefs.hour12)
  const ref = useRef<HTMLDivElement | null>(null)
  const setRef = useCallback((el: HTMLDivElement | null) => {
    ref.current = el
    registerScroller(GUTTER_KEY, el)
  }, [registerScroller])

  useLayoutEffect(() => {
    const el = ref.current
    const scroller = getScroller(paneKey)
    if (!el || !scroller) return
    // An all-day strip appearing or expanding resizes the scroller.
    const align = () => {
      el.style.top = `${scroller.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top}px`
      el.scrollTop = getInitialScrollTop()
    }
    align()
    const ro = new ResizeObserver(align)
    ro.observe(scroller)
    return () => ro.disconnect()
  }, [paneKey, getScroller, getInitialScrollTop])

  return (
    <div ref={setRef} className="absolute bottom-0 left-0 z-1 overflow-hidden pb-5 bg-background pointer-events-none" style={{ width: GUTTER }}>
      <div className="relative" style={{ height: HOURS * HP + TOP_PAD + BOTTOM_PAD }}>
        {/* Every other boundary */}
        {Array.from({ length: HOURS / 2 + 1 }, (_, i) => i * 2).map(h => (
          <span
            key={h}
            data-hour-label
            className="absolute text-2xs text-muted-foreground text-right whitespace-nowrap"
            style={{ top: h * HP + TOP_PAD, left: 0, width: GUTTER - 6, transform: 'translateY(-50%)' }}
          >
            {formatHourLabel(h, hour12)}
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * The day cards behind a pane's columns, filling the nearest positioned
 * ancestor. A card spans the header, the all-day strip and the timeline, so
 * each of those draws its own piece: `className` fills it and rounds its ends.
 */
export function ColumnCards({ count, className }: { count: number; className: string }) {
  return (
    <div className="absolute inset-0 flex gap-1 pointer-events-none" aria-hidden>
      {Array.from({ length: count }, (_, i) => <div key={i} className={cn('flex-1', className)} />)}
    </div>
  )
}

// Merged once at module load rather than per cell: the arguments are
// constant, and `cn` parses them — which a week
// pane was paying 7 columns × HOURS times, per mounted pane.
const HOUR_CELL_CLASS = cn(
  occRadius,
  'absolute inset-x-0 active:bg-accent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
)

interface HourCellsProps {
  /** The day a click in these cells creates into. */
  date: Date
  hour12: boolean
  /** The pane's own onCreate — same signature, forwarded with the snapped time. */
  onCreate?: (date: Date, time: string, duration: string) => void
  /** Builds each button's accessible name from the already-formatted hour boundary — the one thing the two panes word differently. */
  hourAriaLabel: (hourText: string) => string
}

/**
 * One timeline column's hour cells — a button per hour, click/tap or
 * Enter/Space creates an event at that time. Renders a bare fragment: the
 * buttons position absolutely against whichever container the caller puts them
 * in (DayPane's single gutter-inset container, or one week day column), which
 * is the only thing that differs between the two panes.
 */
export function HourCells({ date, hour12, onCreate, hourAriaLabel }: HourCellsProps) {
  // minutesWithinHour is 0 for keyboard-triggered activation (Enter/Space on
  // the hour button), since there's no pointer position to derive it from —
  // that lands the new event at the hour boundary, which is a sensible default.
  const createAt = (h: number, minutesWithinHour: number) => {
    onCreate?.(date, snapCreateTime(h, minutesWithinHour), DEFAULT_CREATE_DURATION)
  }

  const handleHourClick = (h: number) => (e: MouseEvent<HTMLButtonElement>) => {
    // e.detail === 0 for a keyboard-activated click (Enter/Space) — no
    // pointer position to read, so fall back to the top of the hour.
    if (e.detail === 0) { createAt(h, 0); return }
    const rect = e.currentTarget.getBoundingClientRect()
    createAt(h, ((e.clientY - rect.top) / HP) * 60)
  }

  return (
    <>
      {Array.from({ length: HOURS }, (_, h) => h).map(h => (
        <button
          key={h}
          type="button"
          className={HOUR_CELL_CLASS}
          style={{ top: h * HP + TOP_PAD + 1, height: HP - 2 }}
          onClick={handleHourClick(h)}
          aria-label={hourAriaLabel(formatHourBoundary(h, hour12))}
        />
      ))}
    </>
  )
}

interface NowLineProps {
  now: Date
  /**
   * Horizontal insets in px within the caller's positioned container. Both
   * default to 0 (span it fully), which is what a week day column wants; the
   * day view passes `left={GUTTER}` because it hangs the line off the pane's
   * whole canvas rather than off its hour-cell container.
   *
   * These are props rather than a `.now-line` default precisely because the
   * two panes want different spans: the CSS class used to hardcode `left:64px`
   * to match GUTTER, which the week view then had to override inline. Keeping
   * the span at the call site keeps that constant in one place (timelineGeometry)
   * instead of mirroring it into a stylesheet that can't see it drift.
   */
  left?: number
  right?: number
}

/** The current-time indicator, at `now`'s position on the timeline. */
export function NowLine(props: NowLineProps) {
  // Defaults read in the body, not destructured in the signature — a default
  // in a destructured parameter makes the React Compiler silently skip
  // memoizing the component (see OccurrenceCard.tsx, and the lint rule that
  // enforces it).
  const left = props.left ?? 0
  const right = props.right ?? 0
  const nh = props.now.getHours() + props.now.getMinutes() / 60
  return (
    <div className="now-line" style={{ top: nh * HP + TOP_PAD, left, right }}>
      <div className="now-dot" />
    </div>
  )
}
