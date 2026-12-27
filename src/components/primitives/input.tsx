/** Input: shadcn's input in the app's two looks. */
import type * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Input as ShadcnInput } from '../ui/input'
import { cn } from '@/lib/cn'

// text-base below sm: iOS Safari auto-zooms on focus of inputs under 16px.
// The md: size repeats the sm: one, to replace upstream's.
const inputVariants = cva(
  'flex w-full py-0 text-foreground shadow-none transition-colors focus:outline-hidden focus-visible:ring-0 disabled:pointer-events-auto',
  {
    variants: {
      variant: {
        // Boxed control — the house style used across dialogs and forms
        default: 'h-(--control-h) max-sm:h-11 rounded-lg border border-input bg-secondary px-3 font-mono text-base focus:border-ring focus-visible:border-ring sm:text-[0.96875rem] md:text-[0.96875rem]',
        // Chromeless — for inputs embedded in an already-styled wrapper (e.g. a search bar)
        ghost: 'h-auto rounded-none border-none bg-transparent px-0 text-base sm:text-sm md:text-sm',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

type InputProps = React.ComponentProps<typeof ShadcnInput> & VariantProps<typeof inputVariants>

function Input({ className, variant, ...props }: InputProps) {
  return <ShadcnInput {...props} className={cn(inputVariants({ variant }), className)} />
}

export { Input, inputVariants }
