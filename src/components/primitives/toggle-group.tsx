/** ToggleGroup: shadcn's toggle group with separate items; upstream joins them into one bar. */
import type * as React from 'react'
import { ToggleGroup as ShadcnToggleGroup, ToggleGroupItem as ShadcnToggleGroupItem } from '../ui/toggle-group'
import { cn } from '@/lib/cn'

function ToggleGroup(props: React.ComponentProps<typeof ShadcnToggleGroup>) {
  return <ShadcnToggleGroup spacing={1} {...props} className={cn('w-auto justify-center', props.className)} />
}

function ToggleGroupItem(props: React.ComponentProps<typeof ShadcnToggleGroupItem>) {
  return <ShadcnToggleGroupItem {...props} className={cn('min-w-9 shrink transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4', props.className)} />
}

export { ToggleGroup, ToggleGroupItem }
