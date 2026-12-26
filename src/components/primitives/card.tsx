/** Card: shadcn's card as a plain box; whoever renders it lays out the inside (hence flex-row, undoing upstream's column for a caller's `flex`). */
import type * as React from 'react'
import { Card as ShadcnCard } from '../ui/card'
import { cn } from '@/lib/cn'

function Card(props: React.ComponentProps<typeof ShadcnCard>) {
  return <ShadcnCard {...props} className={cn('block flex-row gap-0 rounded-lg border-border-card py-0', props.className)} />
}

export { Card }
