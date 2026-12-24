import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { Flag, List, Repeat2 } from 'lucide-react'
import { isTracked } from '@/types'
import type { Occurrence } from '@/types'
import KindIcon from './KindIcon'
import { fmtT, parseDateString, multidayDisplayTitle } from '@/model'
import { fmtShort } from '@/format'
import { useStore } from '@/store'
import { formatDurationChip, fmtDuration, durationToEndDateTime, fmtEndTime } from '@/format'
import { useOccPainter } from '@/hooks'
import { Checkbox } from './ui/checkbox'
import { Badge } from './primitives/badge'
import { DimmableCard } from './DimmableCard'
import { SurfaceButton } from './primitives/surface-button'
import { cn } from '@/lib/cn'
import { useMotif } from '@/lookPrototype'
import { PRIORITY_LABELS, type OccHue } from '@/occView'
import { occBarVariants, HUE_CHIP } from './primitives/occurrence-variants'

const EMPTY_LISTED_ON: string[] = []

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
}

const titleCls = (isDone: boolean) =>
  cn('text-sm font-medium truncate text-foreground', isDone && 'line-through')

/**
 * The stack sits above the card's full-bleed button, so it takes pointer
 * events itself (for the per-avatar `title` tooltips) and forwards a click to
 * `onOpen` — otherwise it would be a dead spot on an otherwise clickable card.
 * It is hidden from assistive tech: keyboard and screen-reader users reach the
 * entry through that button, which names every participant in its description.
 */
function ParticipantAvatars({ participants, onOpen }: { participants: string[]; onOpen: () => void }) {
  if (!participants.length) return null
  const shown = participants.slice(0, 3)
  const hidden = participants.slice(shown.length)
  const avatarCls = cn(
    'size-5.5 rounded-full border-2 border-card bg-secondary',
    'flex items-center justify-center text-2xs font-semibold',
  )
  return (
    <div
      aria-hidden
      className="flex items-center self-center shrink-0 pl-1 pointer-events-auto cursor-pointer active:opacity-70"
      onClick={onOpen}
    >
      {shown.map((name, i) => (
        <div key={name} title={name} className={cn(avatarCls, 'text-secondary-foreground', i > 0 && '-ml-2')}>
          {name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?'}
        </div>
      ))}
      {hidden.length > 0 && (
        <div title={hidden.join(', ')} className={cn(avatarCls, 'text-muted-foreground -ml-2')}>
          +{hidden.length}
        </div>
      )}
    </div>
  )
}


// The card's meta line is 21px tall (ROW_H_META in agendaRowHeights.ts), the
// height a chip has, so the plain-text "when" and list names pin it.
const WHEN_CLS = 'inline-flex h-[21px] items-center text-xs text-foreground whitespace-nowrap'
const LIST_CLS = 'inline-flex h-[21px] items-center text-xs text-secondary-foreground whitespace-nowrap'

// PROTOTYPE (#1620): the CSS variable behind each hue, for marks that mix it.
const HUE_VAR: Record<OccHue, string> = {
  event: 'var(--primary)', 'priority-1': 'var(--priority-1)', 'priority-2': 'var(--priority-2)',
  'priority-3': 'var(--priority-3)', task: 'var(--task)', note: 'var(--note)', neutral: 'var(--muted-foreground)',
}
// Fill tells the priorities apart without colour.
const FLAG_FILL = { high: 1, medium: 0.4, low: 0 }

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
  } = props
  const showTime = props.showTime ?? 'inline'
  const showDate = props.showDate ?? false
  const showTagsParticipants = props.showTagsParticipants ?? true
  const listedOn = props.listedOn ?? EMPTY_LISTED_ON
  const animate = props.animate ?? true
  const hour12   = useStore(s => s.localePrefs.hour12)
  // Coloring and the meta-row chip are two halves of one preference, so both
  // come from the painter rather than being decided here: by type, the stripe
  // says kind/priority and the chip names the vault; by vault, they swap.
  const painter  = useOccPainter()
  const tone     = painter.tone(occ, now)
  const hue      = painter.hue(occ)
  const chip     = painter.chip(occ)
  const isPast   = tone === 'past'
  // PROTOTYPE (#1620): no stripe; the leading mark carries the hue, and a flag
  // the priority unless the painter's chip already names it.
  const noStripe = useMotif('color')
  const listMarks = useMotif('lists')
  const hueStyle = noStripe ? { '--hue': HUE_VAR[hue] } as CSSProperties : undefined
  const flag     = noStripe && isTracked(occ) && chip?.kind !== 'priority' ? occ.metadata.priority : undefined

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
  const [prevStoreDone, setPrevStoreDone] = useState(storeDone)
  if (storeDone !== prevStoreDone) {
    setPrevStoreDone(storeDone)
    setIsDone(storeDone)
  }
  const title    = (props.showSpanDay && occ.metadata.jsTime
    ? multidayDisplayTitle(occ, occ.metadata.jsTime)
    : undefined) ?? occ.metadata.title

  const t            = fmtT(occ.time, hour12)
  const hasTrack     = isTracked(occ)
  const participants = occ.metadata.participants
  const participantsId = useId()
  const describeParticipants = showTagsParticipants && participants.length > 0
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

  const dateBadge = (() => {
    const d = parseDateString(occ.date)
    return d ? fmtShort(d) : occ.date
  })()

  const dimmed  = isDone || isPast

  const hasDateTimeContent  = (showDate && !!dateBadge) || (showTime !== 'none' && (!!t || !!durationLabel))
  const hasTagsContent      = showTagsParticipants && listedOn.length > 0
  const showMeta            = hasDateTimeContent || hasTagsContent || !!chip

  return (
    <DimmableCard
      data-testid="entry-card"
      dimmed={dimmed}
      className="flex items-stretch gap-2 pl-2 pr-3.5 py-2 min-h-11"
      style={animate ? { animation: 'fadeUp .16s ease both', animationDelay: 'var(--stagger, 0s)' } : undefined}
    >
      <SurfaceButton
        className="absolute inset-0 z-0 rounded-lg"
        aria-label={title}
        {...(props.option && { role: 'option', id: props.option.id, 'aria-selected': props.option.selected })}
        onClick={onOpen}
        aria-describedby={describeParticipants ? participantsId : undefined}
      />
      {describeParticipants && <span id={participantsId} hidden>Participants: {participants.join(', ')}</span>}

      {!noStripe && <span className={cn(occBarVariants({ hue, dimmed }), 'relative z-20')} />}

      <div data-hue-mark={noStripe || undefined} style={hueStyle} className={cn('relative z-20 flex flex-col flex-1 min-w-0 gap-1 py-0.5 pointer-events-none justify-center', dimmed && 'opacity-60')}>
        <div className="flex items-center gap-1.5">
          {/* Icon / checkbox */}
          {(() => {
            const showKind = leadingIcon === 'kind' || (leadingIcon === 'both' && !hasTrack)
            if (showKind) return <span className="shrink-0 w-5 flex items-center justify-center"><KindIcon item={occ} size={13} className={noStripe ? 'text-[var(--mark)]' : 'text-muted-foreground'} /></span>
            if (hasTrack) return (
              <Checkbox
                aria-label={`Mark ${title || 'task'} done`}
                checked={isDone}
                onCheckedChange={() => {
                  setIsDone(d => !d)
                  onToggleDone()
                }}
                className="pointer-events-auto"
                // Its own hover cue, distinct from the card's background
                // change, so it reads as "tick off" rather than "open".
                visualClassName={noStripe
                  ? 'group-data-[state=unchecked]:border-[var(--mark)] group-data-[state=unchecked]:bg-[var(--mark-tint)]'
                  : 'group-hover:border-task'}
                onPointerDown={e => e.stopPropagation()}
                onClick={e => e.stopPropagation()}
              />
            )
            if (noStripe) return <span className="flex w-5 shrink-0 justify-center"><span className="size-2.5 rounded-full bg-[var(--mark)]" /></span>
            return null
          })()}

          {/* Title + recurrence icon grouped so repeat stays left-adjacent to text */}
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className={titleCls(isDone)}>{title}</span>
            {!!occ.ownerId && (
              <Repeat2 size={11} className="stroke-muted-foreground fill-none shrink-0" />
            )}
            {flag && (
              <Flag size={12} role="img" aria-label={`Priority: ${PRIORITY_LABELS[flag]}`} className="shrink-0 fill-current text-[var(--mark)]" fillOpacity={FLAG_FILL[flag]} />
            )}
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
          <div className={cn(noStripe && 'pl-6.5', 'flex gap-1.5 overflow-hidden [mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)]')}>
            {showDate && dateBadge && <span className={WHEN_CLS}>{dateBadge}</span>}
            {showTime !== 'none' && timeRange && <span className={WHEN_CLS}>{timeRange}</span>}
            {showTime !== 'none' && !timeRange && t && <span className={WHEN_CLS}>{t}</span>}
            {showTime !== 'none' && !timeRange && durationLabel && <span className={WHEN_CLS}>{durationLabel}</span>}
            {showTagsParticipants && listedOn.map((label, i) => (
              <span key={label} className={cn(LIST_CLS, listMarks && 'gap-1')}>
                {listMarks && i === 0 && <span className="text-muted-foreground">in</span>}
                {listMarks && <List size={12} className="shrink-0 text-muted-foreground" aria-hidden />}
                {label}
              </span>
            ))}
            {chip && (
              <Badge variant="tag" data-chip={chip.kind} className={chip.hue ? HUE_CHIP[chip.hue] : undefined}>
                {chip.label}
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* Participant avatar stack on the right */}
      {showTagsParticipants && (
        <div className={cn('relative z-20 flex items-center pointer-events-none', dimmed && 'opacity-60')}>
          <ParticipantAvatars participants={participants} onOpen={onOpen} />
        </div>
      )}
      {props.trailing}
    </DimmableCard>
  )
}
