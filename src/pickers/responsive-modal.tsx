import * as React from 'react'
import { useMediaQuery, useReturnFocus } from '@/hooks'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription, DrawerFooter } from '@/components/ui/drawer'
import { X } from 'lucide-react'
import { Separator } from '@/components/primitives/separator'
import { Button } from '@/components/primitives/button'
import { cn } from '@/lib/cn'

const ModalContext = React.createContext(false) // false = mobile (drawer)

// ── Root ─────────────────────────────────────────────────────────

function ResponsiveModal({ open, onOpenChange, forceDialog, autoFocusDrawer, children }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Always render the centered Dialog shell, even below the desktop breakpoint.
   *  For pickers that read poorly as a drawer (e.g. scroll wheels) or that are
   *  nested inside another drawer (to avoid stacking two bottom sheets). */
  forceDialog?: boolean
  /** Move the focus into the drawer too, as the Dialog shell does. Off where
   *  that would raise the on-screen keyboard. */
  autoFocusDrawer?: boolean
  children: React.ReactNode
}) {
  const isDesktop = useMediaQuery("(min-width: 768px)") || !!forceDialog
  return (
    <ModalContext value={isDesktop}>
      {isDesktop
        ? <Dialog open={open} onOpenChange={onOpenChange}>{children}</Dialog>
        // eslint-disable-next-line jsx-a11y/no-autofocus -- moves focus into a modal, as every dialog must
        : <Drawer autoFocus={autoFocusDrawer} open={open} onOpenChange={onOpenChange}>{children}</Drawer>
      }
    </ModalContext>
  )
}

// ── Content ───────────────────────────────────────────────────────
// Drawer: bottom sheet with drag handle.
// Dialog: centered modal — p-0/gap-0 so children own all spacing.

function ResponsiveModalContent({ className, children }: {
  className?: string
  children: React.ReactNode
}) {
  const isDesktop = React.use(ModalContext)
  const returnFocus = useReturnFocus()
  if (!isDesktop) {
    return <DrawerContent {...returnFocus} className={cn('pt-3', className)}>{children}</DrawerContent>
  }
  return (
    <DialogContent {...returnFocus} className={cn('max-w-[calc(100vw-2rem)] rounded-xl sm:max-w-sm p-0 gap-0', className)}>
      {children}
    </DialogContent>
  )
}

// ── Title + separator ─────────────────────────────────────────────
// Both modes use the same small-caps label and a hairline separator.
// Dialog: extra right padding to clear the built-in close button.

function ResponsiveModalTitle({ children, className }: {
  children: React.ReactNode
  className?: string
}) {
  const isDesktop = React.use(ModalContext)
  if (!isDesktop) {
    return (
      <>
        <DrawerTitle className={className}>{children}</DrawerTitle>
        <Separator />
      </>
    )
  }
  return (
    <>
      <DialogTitle className={cn(
        'text-2xs font-bold tracking-[.07em] uppercase text-muted-foreground',
        'px-4.5 pt-4 pb-2 pr-10',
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

interface ResponsiveModalActionsProps {
  onRemove: () => void
  onCancel: () => void
  /** Omit for pickers that confirm on selection: the Set button is then not rendered. */
  onSet?: () => void
  removeLabel?: string
  setDisabled?: boolean
}

// `removeLabel` takes its default via `??` in the body rather than as a
// destructured-parameter default — that shape makes
// babel-plugin-react-compiler silently skip memoizing this component. See
// OccurrenceCard.tsx for the full rationale.
function ResponsiveModalActions(props: ResponsiveModalActionsProps) {
  const { onRemove, onCancel, onSet, setDisabled } = props
  const removeLabel = props.removeLabel ?? 'Remove'
  const isDesktop = React.use(ModalContext)
  return (
    <>
      <Separator />
      <DrawerFooter className={isDesktop ? 'pb-4' : undefined}>
        <Button
          variant="outline"
          size="sm"
          className="text-destructive-text border-destructive hover:bg-background hover-layer hover:text-destructive-text"
          onClick={onRemove}
        >
          <X size={13} />
          {removeLabel}
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          {onSet && <Button size="sm" disabled={setDisabled} onClick={onSet}>Set</Button>}
        </div>
      </DrawerFooter>
    </>
  )
}

export {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalTitle,
  ResponsiveModalDescription,
  ResponsiveModalActions,
}
