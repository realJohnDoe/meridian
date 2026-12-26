/** CommandItem: shadcn's suggestion row with the app's padding, and icons in the text's color. */
import type * as React from 'react'
import { CommandItem as ShadcnCommandItem } from '../ui/command'
import { cn } from '@/lib/cn'

function CommandItem(props: React.ComponentProps<typeof ShadcnCommandItem>) {
  return (
    <ShadcnCommandItem
      {...props}
      className={cn("cursor-pointer rounded-md py-2 [&_svg:not([class*='text-'])]:text-current", props.className)}
    />
  )
}

export { CommandItem }
