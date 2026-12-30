import type { ReactNode } from 'react'
import { Circle } from 'lucide-react'

/** A day's open tasks as a circle and a number, in the month grid and MiniMonth. */
export function TaskCount({ count, children }: { count: number; children?: ReactNode }) {
  return (
    <span className="flex items-center gap-0.5">
      <Circle className="size-2.5 shrink-0" strokeWidth={2.5} aria-hidden />
      {count}
      {children}
    </span>
  )
}
