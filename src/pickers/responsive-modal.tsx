import * as React from 'react'
import { useMediaQuery, useReturnFocus } from '@/hooks'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from '@/components/ui/drawer'
import { X } from 'lucide-react'
import { Separator } from '@/components/primitives/separator'
import { Button } from '@/components/primitives/button'
import { IconButton } from '@/components/primitives/icon-button'
import { cn } from '@/lib/cn'

const ModalContext = React.createContext(false) // false = mobile (drawer)

// ── Root ─────────────────────────────────────────────────────────

function ResponsiveModal({ open, onOpenChange, forceDialog, autoFocusDrawer, repositionInputs, children }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Always render the centered Dialog shell, even below the desktop breakpoint.
   *  For pickers that read poorly as a drawer (e.g. scroll wheels) or that are
   *  nested inside another drawer (to avoid stacking two bottom sheets). */
  forceDialog?: boolean
  /** Move the focus into the drawer too, as the Dialog shell does. Off where
   *  that would raise the on-screen keyboard. */
  autoFocusDrawer?: boolean
  /** Off where the content places itself above the on-screen keyboard. */
  repositionInputs?: boolean
  children: React.ReactNode
}) {
  const isDesktop = useMediaQuery("(min-width: 768px)") || !!forceDialog
  return (
    <ModalContext value={isDesktop}>
      {isDesktop
        ? <Dialog open={open} onOpenChange={onOpenChange}>{children}</Dialog>
        // eslint-disable-next-line jsx-a11y/no-autofocus -- moves focus into a modal, as every dialog must
        : <Drawer autoFocus={autoFocusDrawer} repositionInputs={repositionInputs} open={open} onOpenChange={onOpenChange}>{children}</Drawer>
      }
    </ModalContext>
  )
}

// ── Content ───────────────────────────────────────────────────────
// Drawer: bottom sheet with drag handle, width-capped, no taller than 85dvh.
// The body scrolls below the handle; `min-h-0` lets it shrink inside the flex
// column, or content taller than the screen would push the sheet's top out of
// reach. Upstream scopes its rules to the drawer's direction, so these are too.
// Dialog: centered modal — p-0/gap-0 so children own all spacing. An open
// iOS/iPadOS keyboard shrinks the visual viewport but not the layout viewport,
// so it centers on --vv-top/--vv-height (useVisibleViewportCssVars), which track
// what is actually visible. Upstream's close button has no 44px touch target.

function ResponsiveModalContent({ className, children }: {
  className?: string
  children: React.ReactNode
}) {
  const isDesktop = React.use(ModalContext)
  const returnFocus = useReturnFocus()
  if (!isDesktop) {
    return (
      <DrawerContent
        {...returnFocus}
        className={cn(
          'mx-auto w-full max-w-md border-border pt-3 pb-6 focus:outline-hidden lg:max-w-lg',
          'data-[vaul-drawer-direction=bottom]:max-h-[85dvh] data-[vaul-drawer-direction=bottom]:rounded-t-xl',
          '[&>div:first-child]:mt-2 [&>div:first-child]:h-1 [&>div:first-child]:w-24',
          className,
        )}
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain scroll-pb-20">{children}</div>
      </DrawerContent>
    )
  }
  return (
    <DialogContent
      {...returnFocus}
      showCloseButton={false}
      className={cn(
        'top-[calc(var(--vv-top,0px)+var(--vv-height,100svh)/2)] max-h-[calc(var(--vv-height,100svh)-2rem)] flex flex-col overflow-x-hidden overflow-y-auto scroll-pb-20',
        'gap-0 rounded-xl p-0 sm:max-w-sm',
        className,
      )}
    >
      {children}
      <DialogClose asChild>
        <IconButton label="Close" className="absolute top-4 right-4 opacity-70 transition-opacity hover:opacity-100">
          <X size={16} />
        </IconButton>
      </DialogClose>
    </DialogContent>
  )
}

// ── Title + separator ─────────────────────────────────────────────
// Both modes use the same heading and a hairline separator.
// Dialog: extra right padding to clear the built-in close button.

const TITLE = 'font-heading text-lg font-semibold text-foreground px-4 pb-2'

function ResponsiveModalTitle({ children, className }: {
  children: React.ReactNode
  className?: string
}) {
  const isDesktop = React.use(ModalContext)
  if (!isDesktop) {
    return (
      <>
        <DrawerTitle className={cn(TITLE, 'pt-1', className)}>{children}</DrawerTitle>
        <Separator />
      </>
    )
  }
  return (
    <>
      <DialogTitle className={cn(
        TITLE,
        'pt-4 pr-10',
        className,
      )}>
        {children}
      </DialogTitle>
      <Separator />
    </>
  )
}

// ── Description (always sr-only) ──────────────────────────────────

function ResponsiveModalDescription({ children }: { children: React.ReactNode }) {
  const isDesktop = React.use(ModalContext)
  if (!isDesktop) {
    return <DrawerDescription className="sr-only">{children}</DrawerDescription>
  }
  return <DialogDescription className="sr-only">{children}</DialogDescription>
}

// ── Actions footer ────────────────────────────────────────────────
// Separator + Remove / Cancel / Set row — same layout in both modes.

/** The dialogs' button size: `--action-h`. */
const FOOTER_BUTTON = 'h-(--action-h) text-[0.96875rem]'

interface ResponsiveModalActionsProps {
  /** Omit when there is no saved value: the Remove button is then not rendered. */
  onRemove?: () => void
  /** Omit where closing the shell is the only way out: Cancel is then not rendered. */
  onCancel?: () => void
  /** Omit for pickers that confirm on selection: the Set button is then not rendered. */
  onSet?: () => void
  /** Replaces "Remove", in neutral colours, for a choice that deletes nothing. */
  removeLabel?: string
  setDisabled?: boolean
}

function ResponsiveModalActions({ onRemove, onCancel, onSet, removeLabel, setDisabled }: ResponsiveModalActionsProps) {
  const isDesktop = React.use(ModalContext)
  // Pinned, so a body taller than the shell scrolls behind the buttons.
  return (
    <div className="sticky bottom-0 z-10 bg-background">
      <Separator />
      <div className={cn('flex flex-wrap items-center gap-2 px-4 pt-4', isDesktop && 'pb-4')}>
        {onRemove && (
          <Button
            variant="outline"
            size="sm"
            className={cn(FOOTER_BUTTON, !removeLabel && 'text-destructive-text border-destructive hover:bg-background hover-layer hover:text-destructive-text')}
            onClick={onRemove}
          >
            <X size={13} />
            {removeLabel ?? 'Remove'}
          </Button>
        )}
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          {onCancel && <Button variant="outline" size="sm" className={FOOTER_BUTTON} onClick={onCancel}>Cancel</Button>}
          {onSet && <Button size="sm" className={FOOTER_BUTTON} disabled={setDisabled} onClick={onSet}>Set</Button>}
        </div>
      </div>
    </div>
  )
}

export {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalTitle,
  ResponsiveModalDescription,
  ResponsiveModalActions,
}
