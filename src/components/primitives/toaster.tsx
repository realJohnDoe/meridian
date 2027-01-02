/** Toaster: shadcn's toaster, placed clear of the app's search bar. */
import type * as React from 'react'
import { Toaster as ShadcnToaster } from '../ui/sonner'
import { buttonVariants } from './button'

function Toaster(props: React.ComponentProps<typeof ShadcnToaster>) {
  const edge = { bottom: 'var(--toast-bottom)' }
  return (
    <ShadcnToaster
      // Toast surfaces come from --card/--destructive/--warning vars (index.css),
      // so they follow the active theme. No `richColors`: Sonner's rich-colour
      // rules tie with ours on specificity and load later, so they would win.
      theme="dark"
      position="bottom-center"
      // assignOffset writes these as inline CSS vars, beating the runtime stylesheet.
      // Just above the search bar where there is one (--toast-bottom,
      // index.css). 14px left/right matches the filter overlay horizontal
      // padding.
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
