import { memo } from 'react'
import { cn } from '@/lib/cn'
import { AGENDA_CARD_INSET } from './timelineGeometry'

interface Props {
  variant: 'month' | 'week'
  label: string
}

/**
 * The agenda's always-on month/week rulers — one row per calendar month and
 * per calendar week in the loaded window, regardless of whether that stretch
 * has anything scheduled (see the day-by-day walk in agendaSections.ts). The
 * month divider is the bigger, bolder of the two so the hierarchy reads at a
 * glance while scrolling past long empty stretches. Labels line up with the
 * cards, clear of the meridian line in the gutter.
 */
function AgendaDividerRow({ variant, label }: Props) {
  // pb-2, not pb-1: a divider always precedes a day's own weekday/day-number
  // badge (see AgendaRow), whose two lines now sit close together (DayBadge's
  // gap-0.5, tightened further for non-today days) — the label needs clearly
  // more room below it than that, or the weekday abbreviation reads as part
  // of the divider instead of the badge underneath it.
  if (variant === 'month') {
    return <div className={cn('pr-3.5 pt-6 pb-2 text-lg font-bold text-foreground', AGENDA_CARD_INSET)}>{label}</div>
  }
  return <div className={cn('pr-3.5 pt-3 pb-2 text-xs font-medium text-muted-foreground', AGENDA_CARD_INSET)}>{label}</div>
}

export default memo(AgendaDividerRow)
