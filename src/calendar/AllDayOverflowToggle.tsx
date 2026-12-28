import { ChevronDown, ChevronUp } from 'lucide-react'
import { IconButton } from '@/components/primitives/icon-button'
import { cn } from '@/lib/cn'

// The rows of the all-day strip both panes show before folding the rest behind
// this expand/collapse toggle (paired with `.dv-adoverflow` in index.css) —
// see AllDaySlot, which reserves their height. A "+N" label takes the last row
// once there is more.
export const ALL_DAY_THRESHOLD = 2

interface Props {
  hiddenCount: number
  expanded: boolean
  onToggle: () => void
  className?: string
}

// Icon-only — the "how many are hidden" information now lives in each day's
// own "+N" label (DayPane's single line, or WeekPane's per-day-column one),
// so this toggle only needs to say "there's more, expand/collapse it here".
export function AllDayOverflowToggle({ hiddenCount, expanded, onToggle, className }: Props) {
  if (hiddenCount <= 0) return null
  return (
    <IconButton
      variant="plain"
      hit="pad"
      label={expanded ? 'Show fewer events' : 'Show more events'}
      className={cn('text-muted-foreground hover:text-secondary-foreground shrink-0', className)}
      onClick={onToggle}
    >
      {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
    </IconButton>
  )
}
