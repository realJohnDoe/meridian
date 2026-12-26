import { Circle, CircleCheck, CalendarDays, FileText } from 'lucide-react'
import { isTracked } from '@/types'

/** Minimal shape satisfied by both Occurrence and StoreItem. */
interface Kindable {
  date?: string | null
  metadata: { done?: boolean }
}

interface Props {
  item: Kindable | undefined
  size?: number
  className?: string
}

/**
 * Renders the canonical type icon for any item or occurrence.
 * Logic mirrors occKind(): task (open tracked) → Circle, task (done tracked) →
 * CircleCheck, event (has date) → CalendarDays, note → FileText. The task
 * icons match the agenda's round checkbox, so a task reads the same in search.
 * Treats undefined item as a note.
 *
 * `size` takes its default via `??` in the body rather than as a
 * destructured-parameter default — that shape makes
 * babel-plugin-react-compiler silently skip memoizing this component. See
 * OccurrenceCard.tsx for the full rationale.
 */
export default function KindIcon(props: Props) {
  const { item, className } = props
  const size = props.size ?? 13
  if (isTracked(item)) {
    const Icon = item?.metadata.done ? CircleCheck : Circle
    return <Icon size={size} className={className} />
  }
  if (item?.date)
    return <CalendarDays size={size} className={className} />
  return <FileText size={size} className={className} />
}
