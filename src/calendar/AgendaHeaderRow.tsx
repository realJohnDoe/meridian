import { memo } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'
import { AGENDA_BARE_PAD } from './timelineGeometry'

interface Props {
  label: string
  collapsed: boolean
  count: number
  onToggle: () => void
}

/**
 * The agenda's one remaining full-width header row: the "Overdue" collapse
 * toggle. It sits on the background, not on a sheet: overdue pools many
 * different days into one bucket. HEADER_H in agendaRowHeights.ts is its height.
 *
 * Starts expanded for a small backlog and collapsed for a large one — see
 * calendar/viewState.ts's `useOverdueCollapsed`/`OVERDUE_AUTO_COLLAPSE_THRESHOLD`
 * for the default, and `overdueCollapsed`'s own comment for why an explicit
 * tap here overrides it. `count` is the number of overdue *groups* — one per
 * unfinished series — not the number of occurrences behind them. See
 * overduePool.ts.
 */
function AgendaHeaderRow({ label, collapsed, count, onToggle }: Props) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      className={cn('flex w-full min-h-13 items-center gap-2 pt-3 text-left active:opacity-70', AGENDA_BARE_PAD)}
    >
      <ChevronRight className={cn('size-4 shrink-0 transition-transform', !collapsed && 'rotate-90')} aria-hidden />
      <span className="font-heading text-lg leading-none font-semibold">{label}</span>
      <span className="ml-auto text-sm font-semibold tabular-nums">{count}</span>
    </button>
  )
}

export default memo(AgendaHeaderRow)
