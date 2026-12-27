import type * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/cn'

const pill = 'h-8 px-2.25 text-[0.90625rem] font-normal rounded-lg'

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 border font-medium whitespace-nowrap transition-colors',
  {
    variants: {
      variant: {
        // Small display label — replaces .otag and .etag
        tag: 'px-1.5 py-0.5 text-2xs rounded-lg border-[var(--chip-border)] bg-secondary text-secondary-foreground',
        // Wikilink / topic chip — always primary (indigo); underline only when interactive (applied via className).
        // bg-primary-tint (a tint, not a solid fill) reads as an accent rather than a
        // dominant block; text-chip-tint-foreground (not text-primary-text) is what makes
        // that safe — see the token's doc comment in index.css. A same-hue text color
        // on this tint is what made the original yellow "Low" priority chip unreadable.
        link: 'px-1.5 py-0.5 text-[0.8125rem] rounded-lg border-[var(--chip-border)] bg-primary-tint text-chip-tint-foreground',
        // Interactive toggle chip — replaces .fchip and .pchip
        // Active state driven by aria-pressed; domain colors via className override
        // (see PRIORITY_CLASS/TYPE_CHIP_ACTIVE_CLS). The ::before takes the 40px
        // chip to a 44px touch target.
        chip: [
          'relative h-control min-w-11 justify-center px-2.75 text-[0.96875rem] font-normal rounded-lg border-input bg-transparent text-foreground cursor-pointer active:opacity-70',
          "before:absolute before:inset-x-0 before:-inset-y-[3px] before:content-['']",
          'aria-[pressed=true]:bg-chip-selected aria-[pressed=true]:text-chip-tint-foreground aria-[pressed=true]:border-chip-selected-outline',
          'data-[state=on]:bg-chip-selected data-[state=on]:text-chip-tint-foreground data-[state=on]:border-chip-selected-outline',
        ],
        // A value in the entry editor or a picker row: outlined, or filled once set.
        pill: [pill, 'border-input text-foreground'],
        pillSet: [pill, 'border-chip-selected-outline bg-chip-selected text-chip-tint-foreground'],
      },
    },
    defaultVariants: { variant: 'tag' },
  },
)

interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
}

export { Badge, badgeVariants }
