/** The select's parts that differ from shadcn's; the rest comes from `components/ui/select`. */
import type * as React from 'react'
import {
  SelectContent as ShadcnSelectContent,
  SelectItem as ShadcnSelectItem,
  SelectTrigger as ShadcnSelectTrigger,
} from '../ui/select'
import { cn } from '@/lib/cn'

/** `data-size` replaces upstream's `default`, whose size-scoped height would outrank a caller's `h-*`. */
function SelectTrigger(props: React.ComponentProps<typeof ShadcnSelectTrigger>) {
  return (
    <ShadcnSelectTrigger
      data-size="control"
      {...props}
      className={cn(
        'relative h-(--control-h) max-sm:h-11 w-auto rounded-lg border-input bg-secondary py-0 text-[0.96875rem] font-semibold text-primary-text shadow-none',
        "before:absolute before:inset-x-0 before:-inset-y-[5px] before:content-['']",
        'transition-colors focus:border-ring focus-visible:border-ring focus-visible:ring-0',
        '*:data-[slot=select-value]:block [&>span]:truncate',
        "[&_svg:not([class*='text-'])]:text-current [&>svg]:size-3.5",
        props.className,
      )}
    />
  )
}

function SelectContent(props: React.ComponentProps<typeof ShadcnSelectContent>) {
  return (
    <ShadcnSelectContent
      position="popper"
      align="start"
      {...props}
      className={cn(
        'w-[var(--radix-select-trigger-width)] rounded-lg border-border-subtle text-foreground shadow-lg',
        // Upstream makes the list as wide as the trigger, inside our border.
        '**:data-[radix-select-viewport]:min-w-0',
        props.className,
      )}
    />
  )
}

function SelectItem(props: React.ComponentProps<typeof ShadcnSelectItem>) {
  return (
    <ShadcnSelectItem
      {...props}
      className={cn(
        'cursor-pointer rounded-md text-xs text-foreground transition-colors',
        "[&_svg:not([class*='text-'])]:text-primary-text [&_svg]:size-3.5",
        props.className,
      )}
    />
  )
}

export { SelectTrigger, SelectContent, SelectItem }
