/** Toaster: shadcn's toaster, placed clear of the app's top bar or search bar. */
import type * as React from 'react'
import { Toaster as ShadcnToaster } from '../ui/sonner'
import { buttonVariants } from './button'
import { useMediaQuery } from '@/hooks'

function Toaster(props: React.ComponentProps<typeof ShadcnToaster>) {
  // The breakpoint below which the search bar is always docked at the bottom
  // (useSidebar's isMobile) — not sonner's own 600px one.
  const bottomBar = useMediaQuery('(max-width: 1023px)')
  const edge = bottomBar
    ? { bottom: 'var(--toast-bottom)' }
    : { top: 'calc(var(--th) + 8px)' }
  return (
    <ShadcnToaster
      // Toast surfaces come from --card/--destructive vars (index.css), so they
      // follow the active theme regardless of this.
      theme="dark"
      position={bottomBar ? 'bottom-center' : 'top-center'}
      richColors
      // assignOffset writes these as inline CSS vars, beating the runtime stylesheet.
      // Wide screens: just below the top bar. Narrower: just above the search
      // bar (--toast-bottom, index.css). 14px left/right matches the filter
      // overlay horizontal padding.
      offset={edge}
      mobileOffset={{ ...edge, left: '14px', right: '14px' }}
      style={{ '--width': 'min(calc(100vw - 28px), 402px)' } as React.CSSProperties}
      toastOptions={{
        classNames: {
          toast: 'group toast group-[.toaster]:shadow-lg',
          actionButton: buttonVariants({ variant: 'secondary', size: 'sm' }),
          cancelButton: buttonVariants({ variant: 'ghost', size: 'sm' }),
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
