/**
 * Button: the shadcn button in the app's look. `components/ui/button.tsx` is an
 * exact copy of the registry's, so everything of ours is the class map below,
 * merged over upstream's.
 */
import type * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Button as ShadcnButton, buttonVariants as shadcnButtonVariants } from '../ui/button'
import { cn } from '@/lib/cn'

const overrides = cva('shrink transition-colors [&_svg]:size-4', {
  variants: {
    variant: {
      default: '',
      destructive: 'text-destructive-foreground focus-visible:ring-ring-tint',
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
