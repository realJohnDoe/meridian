import { cn } from '@/lib/cn'
import { LINE_ABOVE_BADGE, LINE_BELOW_BADGE, LINE_CENTER } from './timelineGeometry'
import { startsDay, type AgendaRow, type TodayStretch } from './agendaSections'

interface Props {
  row: AgendaRow
  index: number
  today: TodayStretch
}

/**
 * One agenda row's share of the meridian line: dots down the date column,
 * stopping for the day badge. Each row draws its own over its full box,
 * margins included, so the line has no gaps whatever the virtualizer mounts or
 * measures. Overdue rows are out of date order, so the line skips them.
 */
export function MeridianLine({ row, index, today }: Props) {
  if (row.kind === 'header' || row.kind === 'overdue-group') return null
  const isToday = index >= today.from && index < today.to
  if (!startsDay(row)) return <Dots className="inset-y-0" isToday={isToday} />
  return (
    <>
      {/* Above its badge, a row still belongs to the day before. */}
      <Dots className={LINE_ABOVE_BADGE} isToday={index > today.from && index <= today.to} />
      <Dots className={LINE_BELOW_BADGE} isToday={isToday} />
    </>
  )
}

function Dots({ className, isToday }: { className: string; isToday: boolean }) {
  return (
    <div
      data-today={isToday || undefined}
      className={cn('meridian-dots -translate-x-1/2', LINE_CENTER, className)}
    />
  )
}
