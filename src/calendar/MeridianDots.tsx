interface Props {
  /** The row carries a day badge: the dots stop for it. */
  badge: boolean
  /** On today's rows: how tall the day is and how far down it this row starts. */
  today: { y: number; height: number } | null
}

/** Centre of the day-badge gutter: the row's px-3.5 (14) + half of w-9 (18). */
const LEFT = 14 + 18 - 2.5
/** A badged row's own mt-3, then the badge below it (see AgendaRow's gutter note). */
const BADGE_TOP = 12
const BADGE_BOTTOM = BADGE_TOP + 47

/**
 * PROTOTYPE for #1620, throwaway. One row's share of the meridian line. Each
 * row draws its own, over its full box including margins, so the line has no
 * gaps whatever the virtualizer mounts or measures.
 */
export function MeridianDots({ badge, today }: Props) {
  if (!badge) return <Dots top={0} today={today} />
  return (
    <>
      <div className="meridian-dots" style={{ left: LEFT, top: 0, height: BADGE_TOP - 1 }} />
      <Dots top={BADGE_BOTTOM} today={today} />
    </>
  )
}

function Dots({ top, today }: { top: number; today: Props['today'] }) {
  return (
    <div
      className="meridian-dots"
      data-today={today ? '' : undefined}
      style={{
        left: LEFT, top, bottom: 0,
        ...(today && { '--day-y': `${today.y + top - BADGE_BOTTOM}px`, '--day-h': `${Math.max(today.height - BADGE_BOTTOM, 60)}px` }),
      }}
    />
  )
}
