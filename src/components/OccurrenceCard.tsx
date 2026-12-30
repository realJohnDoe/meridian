import { useId, useState, type ReactNode } from 'react'
import { List, Repeat2 } from 'lucide-react'
import { isTracked } from '@/types'
import type { MeanwhileGroup, Occurrence } from '@/types'
import KindIcon from './KindIcon'
import { fmtT, parseDateString, multidayDisplayTitle } from '@/model'
import { fmtShort } from '@/format'
import { useStore } from '@/store'
import { formatDurationChip, fmtDuration, durationToEndDateTime, fmtEndTime, fmtMeanwhileGroup } from '@/format'
import { useOccPainter } from '@/hooks'
import { PRIORITY_LABELS, shownAs } from '@/occView'
import { Checkbox } from './primitives/checkbox'
import { Badge } from './primitives/badge'
import { DimmableCard } from './DimmableCard'
import { SurfaceButton } from './primitives/surface-button'
import { cn } from '@/lib/cn'
import { HUE_CHIP, HUE_MARK } from './primitives/occurrence-variants'

const EMPTY_LISTED_ON: string[] = []
const EMPTY_MEANWHILE: MeanwhileGroup[] = []

interface OccurrenceCardProps {
  occ: Occurrence
  /** Current time for wall-clock-dependent styling (the painter's tone). Defaults to `new Date()` if omitted. */
  now?: Date
  onOpen: () => void
  onToggleDone: () => void

  /**
   * What to render in the leading slot:
   *   'checkbox' — checkbox for trackable tasks, nothing otherwise
   *   'kind'     — always KindIcon
   *   'both'     — checkbox for trackable tasks, KindIcon otherwise
   */
  leadingIcon: 'checkbox' | 'kind' | 'both'
  /**
   * Where to display the time:
   *   'inline' (default) — chips in the title row
   *   'badge'            — chip in the meta row
   *   'none'             — not shown
   */
  showTime?: 'inline' | 'badge' | 'none'
  /** Show a date badge in the meta row (default: false). */
  showDate?: boolean
  /** Show tags, topics, and participants in the meta row (default: true). */
  showTagsParticipants?: boolean
  /** Show a line per `meanwhile` group under the meta row (default: false). */
  showMeanwhile?: boolean
  /** Titles of files that link to this entry (backlinks). Computed by the caller. */
  listedOn?: string[]
  /**
   * Set to false to suppress the fadeUp entrance animation. Use in virtualized
   * lists where remounting on scroll-in would replay the animation unexpectedly.
   * Defaults to true.
   */
  animate?: boolean
  /**
   * Suffix a multi-day title with "(Day 3/15)", counted from
   * `metadata.jsTime`. Only for lists that show one row per covered day;
   * elsewhere that date is just a representative's. Defaults to false.
   */
  showSpanDay?: boolean
  /** Makes the card's button an option of the listbox it sits in (search results). */
  option?: { id: string; selected: boolean }
  /** Rendered at the card's right edge, e.g. search's hint that Enter opens this one. */
  trailing?: ReactNode
  /**
   * A line on a sheet instead of a card, for the agenda, the undated lists and an entry's items:
   * no border, shadow or scrim, and done or past fade by text colour alone. The
   * parent sets `--row-bg` to what the line sits on. Heights: agendaRowHeights.ts.
   */
  plain?: boolean
  /** Drop the second line altogether, the painter's chip included. */
  titleOnly?: boolean
  /** Rendered after the title; it takes its own pointer events. */
  titleSuffix?: ReactNode
}

// Done and past cards fade by colour, not opacity, which put text below 4.5:1.
const FADED_CLS = 'text-muted-foreground'

/**
 * The stack sits above the card's full-bleed button, so it takes pointer
 * events itself (for the per-avatar `title` tooltips) and forwards a click to
 * `onOpen` — otherwise it would be a dead spot on an otherwise clickable card.
 * It is hidden from assistive tech: keyboard and screen-reader users reach the
 * entry through that button, which names every participant in its description.
 */
function ParticipantAvatars({ participants, dimmed, plain, onOpen }: { participants: string[]; dimmed: boolean; plain: boolean | undefined; onOpen: () => void }) {
  if (!participants.length) return null
  // A "+1" circle would take the room of the person it stands for.
  const shown = participants.slice(0, participants.length > 4 ? 3 : 4)
  const hidden = participants.slice(shown.length)
  const avatarCls = cn(
    'size-5.5 rounded-full border-2 border-card group-hover/card:border-accent bg-avatar',
    'flex items-center justify-center text-2xs font-semibold text-chip-tint-foreground',
    // Opaque, so stacked circles don't show through each other.
    dimmed && ['bg-card ring-1 ring-inset ring-input', FADED_CLS],
    plain && ['size-6 text-[0.8125rem] border-(--row-bg)', dimmed && 'bg-(--row-bg)'],
  )
  const overlap = plain ? '-ml-1' : '-ml-2'
  return (
    <div
      aria-hidden
      className="flex items-center self-center shrink-0 pl-1 pointer-events-auto cursor-pointer active:opacity-70"
      onClick={onOpen}
    >
      {/* Narrow for its text size (a container query in rem follows both the
          card's width and the root font size): one count in place of the
          stack, so the title keeps the width. */}
      <div title={participants.join(', ')} className={cn(avatarCls, '@min-[14rem]/occ:hidden')}>
        {participants.length}
      </div>
      <div className={cn('items-center', 'hidden @min-[14rem]/occ:flex')}>
        {shown.map((name, i) => (
          <div key={name} title={name} className={cn(avatarCls, i > 0 && overlap)}>
            {name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?'}
          </div>
        ))}
        {hidden.length > 0 && (
          <div title={hidden.join(', ')} className={cn(avatarCls, overlap)}>
            +{hidden.length}
          </div>
        )}
      </div>
    </div>
  )
}


// The card's meta line is 21px tall (ROW_H_META in agendaRowHeights.ts), the
// height a chip has, so the plain-text "when" and list names pin it.
const WHEN_CLS = 'inline-flex h-[21px] items-center text-xs text-foreground whitespace-nowrap'
const LIST_CLS = 'inline-flex h-[21px] items-center gap-1 text-xs text-secondary-foreground whitespace-nowrap'
// A plain line's second line is 20px, in 14px text.
const PLAIN_WHEN_CLS = 'h-5 text-sm font-semibold'
const PLAIN_LIST_CLS = 'h-5 text-sm text-muted-foreground'

export default function OccurrenceCard(props: OccurrenceCardProps) {
  // Defaults are pulled out into `??` assignments below rather than written
  // as `showTime = 'inline'` etc. in the destructured params: that shape
  // (an AssignmentPattern inside a destructured parameter) makes
  // babel-plugin-react-compiler bail out of optimizing this whole component,
  // silently — no build or lint error, just no memoization. Verified against
  // the real vite pipeline and the `pnpm run build` bundle; don't undo this
  // without re-checking dist/assets/*.js for a `_c(N)` cache-init call at
  // this function's head. See memory: react-compiler-audit-method.
  const {
    occ,
    now,
    onOpen,
    onToggleDone,
    leadingIcon,
    plain,
  } = props
  const showTime = props.showTime ?? 'inline'
  const showDate = props.showDate ?? false
  const showTagsParticipants = props.showTagsParticipants ?? true
  const listedOn = props.listedOn ?? EMPTY_LISTED_ON
  const animate = props.animate ?? true
  const hour12   = useStore(s => s.localePrefs.hour12)
  // Coloring and the meta-row chip are two halves of one preference, so both
  // come from the painter rather than being decided here: by type, the mark
  // says kind/priority and the chip names the vault; by vault, they swap.
  const painter  = useOccPainter()
  const tone     = painter.tone(occ, now)
  const hue      = painter.hue(occ)
  const chip     = painter.chip(occ)
  const isPast   = tone === 'past'

  // Optimistic local copy of `done` so the checkbox and its dependent styling
  // (strike-through, dim overlay) animate the instant the user clicks, rather
  // than waiting for the store commit — which, for after_completion repeats,
  // can be delayed several frames while the newly-generated next occurrence
  // settles into the virtualized list. Reconciled with the store value below
  // during render (the standard "adjusting state on prop change" pattern —
  // https://react.dev/learn/you-might-not-need-an-effect) once that commit
  // lands (a no-op in the common case where they already match).
  const storeDone = !!occ.metadata.done
  const [isDone, setIsDone] = useState(storeDone)
  // By id too: a pooled overdue row hands this card the next occurrence.
  const doneKey = `${occ.id}|${storeDone}`
  const [prevDoneKey, setPrevDoneKey] = useState(doneKey)
  if (doneKey !== prevDoneKey) {
    setPrevDoneKey(doneKey)
    setIsDone(storeDone)
  }
  const shown    = shownAs(occ)
  const title    = (props.showSpanDay && occ.metadata.jsTime
    ? multidayDisplayTitle(occ, occ.metadata.jsTime)
    : undefined) ?? shown.title
  // Only shown and announced, never written back. A multi-day suffix stays.
  const label    = shown.title ? title : `Untitled${title}`

  const t            = fmtT(occ.time, hour12)
  // A group's side of a task isn't theirs to tick off.
  const hasTrack     = isTracked(occ) && !occ.seenAs
  const participants = shown.participants
  const priority     = occ.metadata.priority
  const meanwhile    = (props.showMeanwhile && shown.meanwhile) || EMPTY_MEANWHILE
  const meanwhileId  = useId()
  const rawDuration  = occ.metadata.duration
  const durationLabel = rawDuration
    ? (occ.time
        ? formatDurationChip(rawDuration, { date: occ.date, time: occ.time }, hour12)
        : fmtDuration(rawDuration))
    : null
  // A same-day timed duration reads as one "9:00 – 9:30" chip rather than a
  // time chip plus an "until 9:30 (30 minutes)" chip — the pair was the most
  // common reason the meta row overflowed its single line.
  const end       = occ.time && rawDuration ? durationToEndDateTime(occ.date, occ.time, rawDuration) : null
  const timeRange = t && end?.date === occ.date ? `${t} – ${fmtEndTime(end.time, hour12)}` : null
  const times     = (timeRange ? [timeRange] : [t, end || !t ? durationLabel : null]).filter(Boolean)

  const dateBadge = (() => {
    const d = parseDateString(occ.date)
    return d ? fmtShort(d) : occ.date
  })()

  // What a screen reader hears after the title. Date and time are in it even
  // when `showDate`/`showTime` leave them undrawn.
  const description = [
    dateBadge,
    ...times,
    priority && `${PRIORITY_LABELS[priority]} priority`,
    showTagsParticipants && participants.length > 0 && `Participants: ${participants.join(', ')}`,
  ].filter(Boolean).join(', ')
  const descriptionId = useId()
  const describedBy   = cn(description && descriptionId, meanwhile.length > 0 && meanwhileId)

  const dimmed  = isDone || isPast
  const slotCls = cn('shrink-0 flex justify-center', plain ? 'w-5.5' : 'w-5')
  const faded   = dimmed && FADED_CLS

  const hasDateTimeContent  = (showDate && !!dateBadge) || (showTime !== 'none' && times.length > 0)
  const hasTagsContent      = showTagsParticipants && listedOn.length > 0
  const showMeta            = !props.titleOnly && (hasDateTimeContent || hasTagsContent || !!chip)

  const Box = plain ? 'div' : DimmableCard

  return (
    <Box
      data-testid="entry-card"
      {...(!plain && { dimmed })}
      className={cn(
        '@container/occ flex flex-wrap items-stretch gap-x-2',
        plain
          ? 'group/card relative isolate content-center px-2 py-1.5 min-h-13.5 rounded-sm bg-(--row-bg) transition-colors hover:bg-accent'
          : 'pl-2 pr-3.5 py-2 min-h-11',
      )}
      style={animate ? { animation: 'fadeUp .16s ease both', animationDelay: 'var(--stagger, 0s)' } : undefined}
    >
      <SurfaceButton
        // The ring is inset because the swipe row clips anything outside, and
        // z-10 lifts it over the dim scrim. A selected search option already
        // has its wrapper's ring.
        className={cn(
          'absolute inset-0 z-0 rounded-lg focus-visible:z-10 focus-visible:ring-inset focus-visible:ring-ring',
          props.option?.selected && 'focus-visible:ring-0',
          plain && 'rounded-sm',
        )}
        aria-label={label}
        {...(props.option && { role: 'option', id: props.option.id, 'aria-selected': props.option.selected })}
        onClick={onOpen}
        aria-describedby={describedBy || undefined}
      />
      {description && <span id={descriptionId} hidden>{description}</span>}

      <div className={cn('relative z-20 flex flex-col flex-1 min-w-0 pointer-events-none justify-center', !plain && 'gap-1 py-0.5')}>
        <div className={cn('flex items-center', plain ? 'gap-2.5' : 'gap-1.5')}>
          {/* Icon / checkbox / dot: always 20px wide, so titles line up. It
              carries the card's hue, also when done. */}
          {(() => {
            const showKind = leadingIcon === 'kind' || (leadingIcon === 'both' && !hasTrack)
            if (showKind) return <span className={cn(slotCls, 'items-center', HUE_MARK[hue])}><KindIcon item={occ} size={13} /></span>
            if (hasTrack) return (
              // The hue sits on the parent: a ticked checkbox inherits its color.
              <span className={cn('contents', HUE_MARK[hue])}>
                <Checkbox
                  aria-label={`Mark ${label} done`}
                  checked={isDone}
                  onCheckedChange={() => {
                    setIsDone(d => !d)
                    onToggleDone()
                  }}
                  // Its own hover cue, distinct from the card's background
                  // change, so it reads as "tick off" rather than "open".
                  className={cn(
                    'pointer-events-auto border-current bg-current-tint hover:bg-current-tint-hover',
                    'data-[state=checked]:border-current-ticked data-[state=checked]:bg-current-ticked',
                    // Grey needs more fill than a hue to differ from a markdown line's empty ring.
                    hue === 'neutral' && 'bg-current-tint-hover hover:bg-current-ticked',
                    // A 44px target that no neighbouring line's overlaps: it
                    // hangs mostly above the tick, which sits high in the line.
                    plain && 'size-5.5 border-[2.5px] before:-top-[8.5px] before:-bottom-[18.5px] before:-left-[10.5px] before:-right-[16.5px]',
                  )}
                  onPointerDown={e => e.stopPropagation()}
                  onClick={e => e.stopPropagation()}
                />
              </span>
            )
            return <span className={cn(slotCls, HUE_MARK[hue])}><span className={cn('rounded-full bg-current', plain ? 'size-3 self-center' : 'size-2.5')} /></span>
          })()}

          {/* Title + recurrence icon grouped so repeat stays left-adjacent to text */}
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className={cn('text-sm font-medium truncate text-foreground', plain && 'text-[1.03125rem] leading-[1.375rem]', isDone && 'line-through', !shown.title && 'text-muted-foreground', faded)}>{label}</span>
            {!!occ.ownerId && (
              <Repeat2 size={plain ? 13 : 11} className="stroke-muted-foreground fill-none shrink-0" />
            )}
            {props.titleSuffix}
          </div>
        </div>

        {/* Meta row — a single non-wrapping chip line, so a card's height
            never depends on how many chips it has. Virtualized lists estimate
            row heights before mounting (agendaRowHeights.ts); a wrapped line
            made the row 27px taller than that estimate, and the virtualizer's
            scroll correction for it was a visible jump. Chips that don't fit
            run off the right edge under a fade, which also signals there is
            more; chips are in priority order, so the trailing backlinks and
            the painter's chip are what get cut. */}
        {showMeta && (
          <div className={cn('flex gap-1.5 overflow-hidden', plain ? 'pl-8' : 'pl-6.5', '[mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)]')}>
            {showDate && dateBadge && <span className={cn(WHEN_CLS, plain && PLAIN_WHEN_CLS, faded)}>{dateBadge}</span>}
            {showTime !== 'none' && times.map(x => <span key={x} className={cn(WHEN_CLS, plain && PLAIN_WHEN_CLS, faded)}>{x}</span>)}
            {showTagsParticipants && listedOn.map((label, i) => (
              <span key={label} className={cn(LIST_CLS, plain && PLAIN_LIST_CLS, faded)}>
                {i === 0 && <span>in</span>}
                <List size={plain ? 13 : 12} className="shrink-0 text-muted-foreground" aria-hidden />
                {label}
              </span>
            ))}
            {chip && (
              <Badge
                variant="tag"
                data-chip={chip.kind}
                className={cn(
                  chip.hue && HUE_CHIP[chip.hue],
                  plain && 'py-0 text-[0.8125rem] leading-4.5',
                  plain && faded && ['border-current bg-transparent', faded],
                )}
              >
                {chip.label}
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* Participant avatar stack on the right */}
      {showTagsParticipants && (
        <div className="relative z-20 flex items-center pointer-events-none">
          <ParticipantAvatars participants={participants} dimmed={dimmed} plain={plain} onOpen={onOpen} />
        </div>
      )}
      {props.trailing}

      {/* Wrapped onto a line of its own, so it runs under the avatars. One
          truncated line per group lets the agenda estimate the height
          (MEANWHILE_LINE_H in agendaRowHeights.ts). */}
      {meanwhile.length > 0 && (
        <div id={meanwhileId} className={cn('relative z-20 basis-full min-w-0 pointer-events-none', plain ? 'pl-8 text-sm text-muted-foreground' : 'pl-6.5 py-0.5 text-xs text-secondary-foreground', faded)}>
          {meanwhile.map((g, i) => (
            // eslint-disable-next-line @eslint-react/no-array-index-key -- a static list whose lines may repeat
            <div key={i} className="truncate">
              <span className="text-muted-foreground">Meanwhile</span> {fmtMeanwhileGroup(g)}
            </div>
          ))}
        </div>
      )}
    </Box>
  )
}
