/**
 * Button: the shadcn button in the app's look. `components/ui/button.tsx` is an
 * exact copy of the registry's, so everything of ours is the class map below,
 * merged over upstream's.
 */
import type * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Button as ShadcnButton, buttonVariants as shadcnButtonVariants } from '../ui/button'
import { cn } from '@/lib/cn'

// On a phone the ::before, centred (and `relative` unless the caller positions the button itself), makes the touch area 44px tall whatever the button's own height.
const PHONE_TOUCH_AREA =
  "max-sm:[&:not(.absolute,.fixed,.sticky)]:relative max-sm:before:absolute max-sm:before:inset-x-0 max-sm:before:top-1/2 max-sm:before:h-11 max-sm:before:-translate-y-1/2 max-sm:before:content-['']"

const overrides = cva(`shrink transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 ${PHONE_TOUCH_AREA}`, {
  variants: {
    variant: {
      default: '',
      destructive: 'text-destructive-foreground',
      outline: 'border-input shadow-none',
      secondary: '',
      ghost: '',
      link: '',
    },
    // `icon` is px, not rem: an icon doesn't grow with the text size, and at 200% a
    // rem square would eat the topbar's room (WCAG 1.4.4).
    // Upstream narrows a button that holds an icon; ours stay the same width.
    size: {
      default: 'has-[>svg]:px-4',
      sm: 'gap-2 has-[>svg]:px-3',
      lg: 'px-8 has-[>svg]:px-8',
      icon: 'size-[36px]',
    },
  },
  defaultVariants: { variant: 'default', size: 'default' },
})

type ButtonVariants = VariantProps<typeof overrides>

/** The button's classes, for something that has to look like one but isn't a `Button`. */
function buttonVariants(props: ButtonVariants) {
  return cn(shadcnButtonVariants(props), overrides(props))
}

type ButtonProps = React.ComponentProps<'button'> & ButtonVariants & { asChild?: boolean }

function Button({ className, ...props }: ButtonProps) {
  return <ShadcnButton {...props} className={cn(overrides(props), className)} />
}

export { Button, buttonVariants }
