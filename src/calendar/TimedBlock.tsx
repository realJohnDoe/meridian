import { fmtT } from '@/model'
import { formatDurationChip, fmtDuration, fmtMeanwhile } from '@/format'
import { SurfaceButton } from '@/components/primitives/surface-button'
import { cn } from '@/lib/cn'
import type { Occurrence } from '@/types'
import { shownAs } from '@/occView'
import { useOccPainter } from '@/hooks'
import { dvBlockVariants } from '@/components/primitives/occurrence-variants'
import { ParticipantCircles } from '@/components/primitives/participant-circles'
import { isDimmed } from './occSort'
import { HP, TOP_PAD, blockGeometry } from './timelineGeometry'

// Badges take a second row, so they only render on blocks with an hour of
// height to spare — a 45-min slot is ~38px, which the title alone fills.
const EVENT_BADGE_MIN_HOURS = 1
// …and only on blocks wide enough for the chips to sit on one line, since
// colliding events narrow the columns and the title (the more important bit)
// should win the space. Two gates because the two chip sets are wildly
// different lengths: fmtDuration spells its length out in full, so a duration
// chip reads "until 3:15 PM (5 hours, 30 minutes)" (~36ch), while a lone start
// time is ~8ch — one threshold sized for the former would needlessly strip the
// latter off perfectly roomy blocks. Enforced as container queries against the
// block itself (see the `@container` marker on SurfaceButton below), so no JS
// measurement is involved. These must stay literal class strings — Tailwind
// only generates what it can see in the source.
const BADGE_WIDTH_GATE = '@max-[280px]/block:hidden'      // start time + duration chip
const TIME_ONLY_WIDTH_GATE = '@max-[96px]/block:hidden'   // start-time chip alone
// Participant circles, by how many there are: shown only where the room left
// under everything else holds them whole.
const CIRCLES_GATE = [
  '[@container(min-width:1rem)_and_(min-height:1rem)]:block',
  '[@container(min-width:1.75rem)_and_(min-height:1rem)]:block',
  '[@container(min-width:2.5rem)_and_(min-height:1rem)]:block',
]
// Block heights, in px: the title line, a `meanwhile` line, and the badge row.
const TITLE_H = 16
const MEANWHILE_H = 14
const BADGE_ROW_H = 14
const GAP_H = 4
// Ghost pill for the time/duration badges: a translucent tint of the block's
// own foreground ink (bg-current), so it contrasts on every block state/theme
// without hardcoding a surface color the way Badge's `tag` variant does.
const eventPillCls =
  'inline-flex items-center rounded-md px-1.5 py-0.5 text-2xs font-medium leading-none bg-current-tint whitespace-nowrap'

interface TimedBlockProps {
  o: Occurrence
  dh: number
  colIndex: number
  totalCols: number
  /** px left free at the right edge — see blockGeometry. */
  reserve?: number
  hour12: boolean
  onOpen: (o: Occurrence) => void
  /** Wraps the title instead of truncating it — the week view's columns are
   * too narrow to fit most titles on one line, so they wrap onto a second
   * rather than clipping. It also leaves out `meanwhile` groups. Unset
   * (truncate) for the day view's wider blocks. */
  compact?: boolean
}
// painter.hue(o)/isDimmed(o) intentionally keep occState's default (true wall
// clock), not a pane-frozen clockValue a caller might have on hand, which is
// `today` midnight for other days and would misclassify a cross-midnight
// duration. sortOccs runs inside a memo and accepts that imprecision.
export function TimedBlock({ o, dh, colIndex, totalCols, reserve, hour12, onOpen, compact }: TimedBlockProps) {
  const h   = (o.metadata.jsTime?.getHours() ?? 0) + (o.metadata.jsTime?.getMinutes() ?? 0) / 60
  const top = h * HP + TOP_PAD + 1
  const height = Math.max(dh * HP - 4, 28)

  const { left, width } = blockGeometry(colIndex, totalCols, reserve)

  // Locale-aware start time and a "until HH:MM (1 hour)" duration chip, instead
  // of the old `10:00 · 1h` line.
  const timeLabel = fmtT(o.time, hour12)
  const durationLabel = o.metadata.duration
    ? (o.time
        ? formatDurationChip(o.metadata.duration, { date: o.date, time: o.time }, hour12)
        : fmtDuration(o.metadata.duration))
    : null

  // Same chip OccurrenceCard shows, on the same terms — the vault's name while
  // coloring by type, the priority while coloring by vault (see OccPainter).
  const painter = useOccPainter()
  const chip = painter.chip(o)
  // hue (not tone) so a done/past block keeps its own colour, dimmed rather
  // than lost — see dvBlockVariants' doc comment. isDimmed is called with no
  // `now` arg, matching the wall-clock default noted above.
  const hue = painter.hue(o)
  const dimmed = isDimmed(o)

  const shown = shownAs(o)
  const groups = (!compact && shown.meanwhile) || []
  // Groups win over the badges: the timeline already shows the time. Padding
  // gives way next, then lines: groups that don't get their own share the last
  // one, or the title's in a block with room for nothing else.
  const relaxedH = 16 + TITLE_H + GAP_H + groups.length * MEANWHILE_H
  const relaxed = dh >= EVENT_BADGE_MIN_HOURS && (groups.length === 0 || relaxedH <= height)
  const showBadges = relaxed && (groups.length === 0 || relaxedH + GAP_H + BADGE_ROW_H <= height)
  const lineCount = Math.min(groups.length, Math.floor((height - 8 - TITLE_H) / MEANWHILE_H))
  const groupLines = lineCount > 0
    ? [...groups.slice(0, lineCount - 1).map(g => fmtMeanwhile([g])), fmtMeanwhile(groups.slice(lineCount - 1))]
    : []
  // Whole 16px title lines that fit between the block's vertical padding (8 or
  // 4px per side), so a short block truncates to one line instead of cutting
  // the second in half.
  const titleLines = Math.max(1, Math.floor((height - (relaxed ? 16 : 8)) / 16))
  const badgeWidthGate = durationLabel ? BADGE_WIDTH_GATE : TIME_ONLY_WIDTH_GATE
  const people = shown.participants
  const ariaLabel = [shown.title, timeLabel, o.metadata.duration, chip?.label, fmtMeanwhile(groups), people.length > 0 && `Participants: ${people.join(', ')}`].filter(Boolean).join(', ')

  return (
    <SurfaceButton
      className={cn(
        dvBlockVariants({ hue, dimmed, done: o.metadata.done }),
        // gap-1 both matches the title/meta spacing OccurrenceCard uses and
        // overrides the gap-2 Button's base classes apply — in this flex-col
        // that gap lands between the title and the badge row, and its 8px is
        // what pushed a 1h block's content (8+16+8+14+8 = 54px) past the 52px
        // it has to render in. At gap-1 that comes to 50px and fits.
        '@container/block absolute flex flex-col items-start px-2 text-xs font-medium overflow-hidden transition-colors',
        // Square, to fill the day column; Button's base classes round it otherwise.
        'rounded-none',
        // Sub-hour blocks bottom out at a 28px floor, which py-2 would overflow
        // on the title's 16px line box alone (8+16+8), clipping its descenders.
        relaxed ? 'py-2 gap-1' : 'py-1 gap-0',
        // Blocks sit inside a pointer-events-none positioning wrapper (see
        // DayPane) so empty timeline space still click-creates underneath —
        // this opts each block itself back in.
        'pointer-events-auto',
      )}
      style={{ top, height, left, width }}
      onClick={() => onOpen(o)}
      aria-label={ariaLabel}
      data-occ-key={o.id}
    >
      <div
        className={cn(
          'w-full shrink-0 font-semibold overflow-hidden',
          compact
            // On a phone a one-line title fills its line instead of stopping at a
            // word: "Weekly plan…", not "Weekly…".
            ? cn('whitespace-normal line-clamp-2', titleLines > 1 ? 'break-words' : 'max-sm:break-all')
            : 'text-ellipsis whitespace-nowrap',
        )}
        style={compact ? { WebkitLineClamp: Math.min(titleLines, 2) } : undefined}
      >
        {shown.title}
        {groups.length > 0 && lineCount === 0 && (
          <span className="font-normal"> {fmtMeanwhile(groups)}</span>
        )}
      </div>
      {groupLines.length > 0 && (
        <div className="w-full shrink-0 font-normal leading-3.5">
          {/* eslint-disable-next-line @eslint-react/no-array-index-key -- a static list whose lines may repeat */}
          {groupLines.map((line, i) => <div key={i} className="truncate">{line}</div>)}
        </div>
      )}
      {/* Whatever height the lines above leave. A size container, so the
          circles show only where they fit, and go before anything else does. */}
      {(showBadges || people.length > 0) && (
        <div className="flex-1 self-stretch min-h-0 flex flex-wrap content-start items-start gap-1 overflow-hidden [container-type:size]">
          {showBadges && (
            <div className={cn('contents', badgeWidthGate)}>
              {timeLabel && <span className={eventPillCls}>{timeLabel}</span>}
              {durationLabel && <span className={eventPillCls}>{durationLabel}</span>}
              {chip && <span className={eventPillCls}>{chip.label}</span>}
            </div>
          )}
          {people.length > 0 && (
            // The inline-flex inside keeps a done block's line-through off the initials.
            <div aria-hidden className={cn('hidden h-4 leading-none', CIRCLES_GATE[Math.min(people.length, 3) - 1])}>
              <span className="inline-flex align-top">
                <ParticipantCircles participants={people} count={2} className="size-4 border border-input bg-card text-2xs leading-none text-foreground" overlapClassName="-ml-1" />
              </span>
            </div>
          )}
        </div>
      )}
    </SurfaceButton>
  )
}
