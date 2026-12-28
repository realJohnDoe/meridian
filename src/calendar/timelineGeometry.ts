// Layout constants shared across the calendar views, in three clusters: the
// day-cell chrome below, the agenda's paddings, and the day/week timeline
// scale after it. Each lives
// here rather than inside one of its consumers because a value four sibling
// views read shouldn't be owned by whichever one happened to define it first.

// ── CELL CHROME ──────────────────────────────────
// Cell-chrome class strings, shared between MonthGrid's CalCell and
// MonthView's invisible chrome sentinel so the bar overlay's top offset can
// be MEASURED from a real replica rather than hand-computed — the day-number
// number, cell padding, or the flex gap can change without silently breaking
// bar↔row alignment (see `barTop`, hoisted and measured once in MonthView
// since it's month-independent). BADGE_CLASS is WeekPane's week-number badge.
export const CELL_CLASS = 'flex flex-col items-stretch p-[3px_2px_2px] sm:px-1 rounded-sm bg-day-sheet transition-colors overflow-hidden min-h-0 w-full'
// The month cell's date number, top left, coloured by the caller. Its `h-5` is
// BADGE_H below, like BADGE_CLASS's.
export const MONTH_NUMBER_CLASS = 'self-start h-5 px-0.5 mb-px shrink-0 font-heading text-lg leading-5 font-semibold'
export const BADGE_CLASS = 'text-xs font-medium text-muted-foreground w-5 h-5 flex items-center justify-center rounded-full shrink-0 mb-px'
export const OCC_LIST_CLASS = 'flex flex-col gap-0.5 flex-1 overflow-hidden'
// BADGE_CLASS's and MONTH_NUMBER_CLASS's `h-5` as a number, for the callers that need that height
// in JS pixel math rather than as a class (WeekPane's all-day row height,
// MonthView's pre-measurement bar offset). Tailwind's `5` step is 1.25rem =
// 20px — keep the two in step if `h-5` above ever changes.
export const BADGE_H = 20
// Month-view chips: below `sm` a 14px chip whose 10px title is clipped without
// an ellipsis, to fit as many letters as a phone's cell allows; from `sm` up a
// 24px chip (WCAG 2.2 target size). MonthView's row sentinel mirrors the two
// heights as `h-3.5 sm:h-6`.
export const MONTH_PILL_CLASS = 'min-h-3.5 px-0.5 sm:min-h-6 sm:px-1.5 py-px text-2xs leading-3 sm:text-xs sm:leading-4 max-sm:[&>span]:text-clip'
// Height of the week view's all-day rows and of every tappable chip there.
export const ALLDAY_ROW_H = 24

// ── AGENDA ───────────────────────────────────────
// Horizontal padding of the agenda's rows, inside the list's own px-2.5. Every
// row on a day's sheet takes the first; what sits on the background between
// the sheets (dividers, Overdue) takes the second.
export const AGENDA_SHEET_PAD = 'px-2 lg:px-6'
export const AGENDA_BARE_PAD = 'px-1.5 lg:px-6'
// Room for the date at the left of a day other than today: sheet pad + a 50px
// column + 26px. 22vw keeps room for the entries at large text sizes.
export const AGENDA_DATE_INSET = 'pl-[min(5.25rem,22vw)] lg:pl-25'

// ── DAY/WEEK TIMELINE ────────────────────────────
// Plain numbers, not Tailwind classes/vars, because they feed JS pixel math
// (scrollTo, pointer-offset calcs for click-to-create) that must run
// synchronously. Each is still snapped to a Tailwind step for consistency
// with the rest of the app (see index.css §4). Shared by DayPane and the week
// view's per-day columns — both timelines are the same scale, just diced into
// a different number of columns.
export const HOURS = 24               // hours shown on the timeline
export const HP = 56                  // px per hour (timeline scale, not a spacing gap)
export const GUTTER = 48              // px reserved for the left hour-label column — Tailwind `12` step
export const RIGHT_PAD = 8            // px breathing room to the right edge of the screen — `2` step
// px right padding for the week view's day-column rows (header, all-day
// strip, hourly grid) — equals the `gap-1` between their day cards, so the
// last card sits as far from the pane edge as from its neighbour. Distinct
// from RIGHT_PAD above, which the day view's single card uses.
export const COL_RIGHT_PAD = 4
export const COL_GAP = 6              // px gap between simultaneous (colliding) event columns — `1.5` step
export const MIN_COL_WIDTH = 50       // px below which a week view block's title stops being readable
export const MORE_WIDTH = 24          // px of the week view's "+N" strip — WCAG 2.5.8's minimum target
export const TOP_PAD = 8              // px headroom above 0:00 so its label isn't clipped — `2` step
export const BOTTOM_PAD = 8           // px breathing room below 24:00 — `2` step
export const DEFAULT_SCROLL_HOUR = 7  // hour scrolled into view on mount
const CREATE_SNAP_MIN = 15            // minutes new events snap to when created via click
export const DEFAULT_CREATE_DURATION = '1h'

// Memo table for formatHourBoundary, one entry per (hour12, h) — the whole
// domain is 2 × (HOURS + 1) strings, so it is built once per clock format and
// then never again for the life of the tab.
//
// Load-bearing, not a micro-optimization: the 12h branch below builds a Date
// and runs Intl formatting, and every hour cell asks for its own label (see
// HourCells in timelineScaffold.tsx). A week pane is 7 columns × HOURS cells,
// and the carousel keeps PANE_COUNT of them mounted, so one pane-window change
// used to run ~965 Intl formats in a single synchronous commit — profiled at
// ~750ms of the ~1.2s frame that froze a swipe mid-animation. The unit tests
// never caught it because they pin hour12 to false (see test-utils), which
// takes the cheap branch; the expensive one is what every en-US user gets.
const hourLabelCache = new Map<boolean, readonly string[]>()

function computeHourBoundary(h: number, hour12: boolean): string {
  if (!hour12) return h === HOURS ? '24:00' : `${String(h).padStart(2, '0')}:00`
  const d = new Date(); d.setHours(h % HOURS, 0, 0, 0)
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true })
}

/** Localized hour-boundary label (0:00…24:00), matching the Intl formatting fmtT uses for event times. */
export function formatHourBoundary(h: number, hour12: boolean): string {
  // Only 0…HOURS is tabulated — that is the whole domain the timeline asks
  // for. Anything outside it falls through to the uncached computation rather
  // than reading past the table.
  if (h < 0 || h > HOURS || !Number.isInteger(h)) return computeHourBoundary(h, hour12)
  let labels = hourLabelCache.get(hour12)
  if (!labels) {
    labels = Array.from({ length: HOURS + 1 }, (_, i) => computeHourBoundary(i, hour12))
    hourLabelCache.set(hour12, labels)
  }
  return labels[h]!
}

/**
 * Horizontal geometry for one column of a collision-packed group of event
 * blocks (see computeColumns) — column-relative, not pane-relative: it has no
 * GUTTER/RIGHT_PAD term of its own, so the result is meant to be read inside
 * a positioned container that already carries those insets (DayPane's hour-
 * cells container, or a week view's single day column). That's what lets the
 * same geometry serve a 1-column-wide day pane and an N-column-wide week
 * pane without TimedBlock itself knowing which one it's in. `reserve` is px
 * left free at the right edge (the week view's "+N" strip).
 */
export function blockGeometry(colIndex: number, totalCols: number, reserve = 0): { left: string; width: string } {
  const colWidth = `(100% - ${(totalCols - 1) * COL_GAP + reserve}px) / ${totalCols}`
  const left = `calc(${colIndex} * ((${colWidth}) + ${COL_GAP}px))`
  const width = `calc(${colWidth})`
  return { left, width }
}

/**
 * Snaps a click/tap position within an hour cell to the nearest
 * CREATE_SNAP_MIN-minute mark, clamped so a new event can't be created
 * starting past the last valid slot of the day. Returns an "HH:MM" string.
 */
export function snapCreateTime(h: number, minutesWithinHour: number): string {
  const minutesFromMidnight = h * 60 + minutesWithinHour
  const snapped = Math.round(minutesFromMidnight / CREATE_SNAP_MIN) * CREATE_SNAP_MIN
  const clamped = Math.min(Math.max(snapped, 0), HOURS * 60 - CREATE_SNAP_MIN)
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`
}

/** The gutter's short form of a boundary: "8 AM" on a 12h clock, "08:00" on a 24h one. */
export function formatHourLabel(h: number, hour12: boolean): string {
  const label = formatHourBoundary(h, hour12)
  return hour12 ? label.replace(':00', '') : label
}
