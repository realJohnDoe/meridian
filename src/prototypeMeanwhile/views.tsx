/** PROTOTYPE (#1657): how each variant shows groups in the agenda and the day view. */
import { UsersRound } from 'lucide-react'
import type { Occurrence } from '@/types'
import type { OccHue } from '@/occView'
import { cn } from '@/lib/cn'
import { SurfaceButton } from '@/components/primitives/surface-button'
import { dvBlockVariants, occRadius } from '@/components/primitives/occurrence-variants'
import { alongside, asideOf, groupsAt, list, phrase, usePrototype, type Group } from './model'

export function useMeanwhile(occ: Occurrence) {
  const s = usePrototype()
  const others = alongside(occ, groupsAt(s, occ.entryKey, occ.date))
  return { variant: s.variant, others, active: others.length > 0 }
}

const initials = (name: string) => name.trim().charAt(0).toUpperCase()

/** B: people who are together sit in one outlined pod. */
function Pod({ group, strong, onBlock }: { group: Group; strong?: boolean; onBlock?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border pr-1.5 text-2xs leading-none whitespace-nowrap',
        !onBlock && 'py-0.5 pl-0.5',
        onBlock ? 'border-current' : strong ? 'border-mark-event bg-event-tint' : 'border-input bg-secondary',
      )}
    >
      <span className="flex">
        {group.participants.map((p, i) => (
          <span key={p} title={p} className={cn(
            'rounded-full flex items-center justify-center font-semibold border',
            onBlock ? 'size-4.5 bg-current-tint border-current' : 'size-5 bg-avatar border-card text-chip-tint-foreground',
            i > 0 && '-ml-1',
          )}>{initials(p)}</span>
        ))}
      </span>
      <span className="font-medium">{group.title ?? list(group.participants)}</span>
    </span>
  )
}

/** Under the title and time on an agenda card. Variant C adds cards instead, see `SplitCards`. */
export function CardMeanwhile({ occ }: { occ: Occurrence }) {
  const { variant, others, active } = useMeanwhile(occ)
  if (!active) return null
  if (variant === 'A') return (
    <div className="pl-6.5 flex flex-col gap-0.5 text-xs text-secondary-foreground">
      {others.map((g, i) => (
        <span key={i} className="flex gap-1.5 items-baseline">
          <span className="text-muted-foreground shrink-0">Meanwhile</span>
          <span className="min-w-0">{phrase(g)}</span>
        </span>
      ))}
    </div>
  )
  if (variant === 'B') return (
    <div className="pl-6.5 flex flex-wrap gap-1.5 text-foreground">
      <Pod strong group={{ participants: occ.metadata.participants, title: asideOf(occ)?.group.title }} />
      {others.map((g, i) => <Pod key={i} group={g} />)}
    </div>
  )
  const aside = asideOf(occ)
  return aside
    ? <div className="pl-6.5 text-xs text-muted-foreground">During {aside.eventTitle} ({list(aside.eventPeople)})</div>
    : null
}

/** C: every group hangs off the event as a card of its own. */
export function SplitCards({ occ, onOpen }: { occ: Occurrence; onOpen: () => void }) {
  const { variant, others } = useMeanwhile(occ)
  if (variant !== 'C' || asideOf(occ)) return null
  return others.map((g, i) => (
    <div key={i} className="relative pl-6">
      <span aria-hidden className="absolute left-3 -top-1 h-[calc(50%+0.25rem)] w-3 border-l-2 border-b-2 border-mark-event rounded-bl-md" />
      <SurfaceButton
        className="mt-1 w-full min-h-11 rounded-lg border border-input bg-card px-3 py-1.5 text-sm hover:bg-accent"
        onClick={onOpen}
      >
        <UsersRound size={14} className="shrink-0 text-mark-event" />
        <span className="min-w-0">{phrase(g)}</span>
      </SurfaceButton>
    </div>
  ))
}

/** Inside a day-view block, for A and B. */
export function BlockMeanwhile({ occ }: { occ: Occurrence }) {
  const { variant, others, active } = useMeanwhile(occ)
  if (!active) return null
  if (variant === 'B') return (
    <div className="flex flex-wrap gap-1">
      <Pod onBlock group={{ participants: occ.metadata.participants, title: asideOf(occ)?.group.title }} />
      {others.map((g, i) => <Pod key={i} onBlock group={g} />)}
    </div>
  )
  if (variant === 'C') {
    const aside = asideOf(occ)
    return aside ? <div className="truncate w-full font-normal">During {aside.eventTitle} ({list(aside.eventPeople)})</div> : null
  }
  return others.map((g, i) => (
    <div key={i} className="w-full truncate font-normal">Meanwhile {phrase(g)}</div>
  ))
}

/** C: the day-view block becomes side-by-side lanes, one per group. */
export function BlockLanes({ occ, hue, dimmed, style, onOpen }: {
  occ: Occurrence; hue: OccHue; dimmed: boolean; style: React.CSSProperties; onOpen: () => void
}) {
  const { others } = useMeanwhile(occ)
  const main: Group = { title: occ.metadata.title, participants: occ.metadata.participants }
  return (
    <div className="absolute flex gap-0.5 pointer-events-auto" style={style}>
      {[main, ...others].map((g, i) => (
        <SurfaceButton
          key={i}
          aria-label={phrase(g)}
          onClick={onOpen}
          className={cn(
            'flex-1 basis-0 min-w-0 h-full flex-col items-start gap-0.5 px-2 py-1.5 text-xs overflow-hidden',
            occRadius,
            i === 0
              ? dvBlockVariants({ hue, dimmed })
              : 'bg-card border-2 border-mark-event text-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <span className="w-full truncate font-semibold">{g.title ?? phrase(g)}</span>
          {g.title && <span className="w-full truncate">{phrase({ participants: g.participants })}</span>}
        </SurfaceButton>
      ))}
    </div>
  )
}
