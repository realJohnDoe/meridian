/**
 * SurfaceButton — a layout-neutral interactive surface built on shadcn Button.
 *
 * Use this as a drop-in for click-only <div>s that need keyboard / SR support
 * but whose visual layout is entirely caller-controlled via className.
 *
 * Compared to raw `Button variant="ghost"`:
 * - No min-height / padding / font-weight presets
 * - No default hover background (callers supply their own via className)
 * - Inherits the Button's focus-visible ring, drawn inset: event blocks sit edge to edge, and an outer ring would be covered or clipped and disabled states
 */
import type * as React from 'react'
import { Button } from './button'
import { cn } from '@/lib/cn'

type SurfaceButtonProps = React.ComponentProps<typeof Button>

function SurfaceButton({ className, ...props }: SurfaceButtonProps) {
  return (
    <Button
      variant="ghost"
      className={cn(
        // reset Button's opinionated defaults
        'h-auto p-0 font-normal focus-visible:ring-inset justify-start text-left whitespace-normal',
        // caller owns hover styling
        'hover:bg-transparent',
        // pure-CSS press feedback: paints on the next frame whatever JS is doing
        'active:bg-accent',
        className,
      )}
      {...props}
    />
  )
}

export { SurfaceButton }
