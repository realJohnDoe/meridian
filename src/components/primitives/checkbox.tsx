/**
 * Checkbox: shadcn's checkbox as the app's round tick, 20px unless `className`
 * sizes it, with a 44px touch target that takes no layout space.
 */
import type * as React from 'react'
import { Checkbox as ShadcnCheckbox } from '../ui/checkbox'
import { cn } from '@/lib/cn'

function Checkbox(props: React.ComponentProps<typeof ShadcnCheckbox>) {
  return (
    <ShadcnCheckbox
      {...props}
      className={cn(
        'relative inline-flex size-5 items-center justify-center rounded-full border-2 border-muted-foreground shadow-none',
        'touch-manipulation transition-colors duration-150',
        "before:absolute before:-inset-3.5 before:content-['']",
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
        // `indeterminate` ("some, not all") gets the same fill as `checked` so
        // it reads as "on" at a glance — only the glyph inside (dash vs. check)
        // tells the two apart, matching the Finder/Gmail/Explorer convention.
        'data-[state=checked]:border-green-ticked data-[state=checked]:bg-green-ticked data-[state=checked]:text-inherit',
        'data-[state=indeterminate]:border-green-ticked data-[state=indeterminate]:bg-green-ticked',
        '[&>span]:flex [&>span]:size-full [&>span]:items-center [&>span]:justify-center',
        // ink-light, not chip-tint-foreground: chip-tint-foreground flips to
        // dark ink in light themes (measurably better contrast — 7-10:1 there
        // vs ink-light's 1.95-2.59:1, under the 3:1 icon-contrast floor — see
        // git history), but a checkmark that's light in dark themes and dark in
        // light themes read as inconsistent. Kept uniformly light per design
        // call, same kind of override as the on-accent text choices in index.css.
        '[&_svg]:size-[55%] [&_svg]:stroke-(--ink-light) [&_svg]:stroke-[2.5]',
        // Upstream only draws the check, so the dash is a pseudo-element with
        // the proportions of lucide's Minus.
        'data-[state=indeterminate]:[&_svg]:hidden',
        'data-[state=indeterminate]:[&>span]:after:h-[7%] data-[state=indeterminate]:[&>span]:after:w-[39%]',
        'data-[state=indeterminate]:[&>span]:after:rounded-full data-[state=indeterminate]:[&>span]:after:bg-(--ink-light)',
        props.className,
      )}
    />
  )
}

export { Checkbox }
