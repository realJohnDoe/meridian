/** PopoverContent: shadcn's popover without its padding, kept clear of the screen edge and the keyboard. */
import type * as React from 'react'
import { PopoverContent as ShadcnPopoverContent } from '../ui/popover'
import { useKeyboardInset } from '@/hooks'
import { cn } from '@/lib/cn'

function PopoverContent(props: React.ComponentProps<typeof ShadcnPopoverContent>) {
  // Radix measures collisions against the *layout* viewport, which an on-screen
  // keyboard does not shrink, so a popover anchored to a low trigger opens
  // straight into the keyboard. Feeding the covered strip in as bottom collision
  // padding makes Radix flip it above the trigger instead — and the Command's
  // input sits at the top of the popover, so a flipped-up one keeps that input
  // in the visible band.
  //
  // Height capping needs no JS: --vv-height (published by useVisibleViewportCssVars)
  // already tracks the visible strip, so the max-h utility below handles it.
  const keyboardInset = useKeyboardInset()
  return (
    <ShadcnPopoverContent
      align="start"
      // Radix defaults this to 0, which lets a collision-shifted popover rest
      // exactly on the viewport edge. 14px matches the screen edge (AgendaRow's
      // mx-3.5) the rest of the app sits on.
      collisionPadding={{ top: 14, bottom: keyboardInset + 14, left: 14, right: 14 }}
      {...props}
      className={cn('max-h-[calc(var(--vv-height,100svh)-2rem)] max-w-[calc(100vw-28px)] overflow-y-auto rounded-lg border-input p-0 shadow-lg', props.className)}
    />
  )
}

export { PopoverContent }
