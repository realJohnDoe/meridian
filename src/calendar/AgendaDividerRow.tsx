import { memo } from 'react'
import { cn } from '@/lib/cn'
import { AGENDA_BARE_PAD } from './timelineGeometry'

interface Props {
  variant: 'month' | 'week'
  label: string
}

/**
 * The agenda's always-on month/week rulers — one row per calendar month and
 * per calendar week in the loaded window, regardless of whether that stretch
 * has anything scheduled (see the day-by-day walk in agendaSections.ts). The
 * month divider is the bigger, bolder of the two so the hierarchy reads at a
 * glance while scrolling past long empty stretches. The space below a label is
 * mostly the next day-head's own.
 */
function AgendaDividerRow({ variant, label }: Props) {
  if (variant === 'month') {
    return <div className={cn('pt-8 pb-1 font-heading text-[1.625rem] leading-none font-semibold text-foreground', AGENDA_BARE_PAD)}>{label}</div>
  }
  return <div className={cn('pt-7 pb-0.5 text-[0.90625rem] leading-4.5 font-semibold text-muted-foreground', AGENDA_BARE_PAD)}>{label}</div>
}

export default memo(AgendaDividerRow)
