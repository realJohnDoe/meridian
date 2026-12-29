/**
 * The confirm dialog's parts that differ from shadcn's; the rest comes from
 * `components/ui/alert-dialog`. The overlay's look and the z-index of both are
 * in index.css, since upstream's content renders its own overlay.
 */
import { useId, type ComponentProps, type ReactNode } from 'react'
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui'
import { AlertDialogContent, AlertDialogHeader as ShadcnAlertDialogHeader } from '../ui/alert-dialog'
import { Button } from './button'
import { useReturnFocus } from '@/hooks'
import { cn } from '@/lib/cn'

/**
 * AlertDialogContent at the app's confirm-dialog size: full width less a 1rem
 * gutter on phones, max-w-md from sm up. `data-size` replaces
 * upstream's `default`, whose size-scoped rules would outrank these classes and
 * the header's. It returns focus to the opener on close (`useReturnFocus`).
 */
function ConfirmDialogContent(props: ComponentProps<typeof AlertDialogContent>) {
  const returnFocus = useReturnFocus(props)
  return <AlertDialogContent data-size="confirm" {...props} {...returnFocus} className={cn('rounded-xl sm:max-w-md', props.className)} />
}

function AlertDialogHeader(props: ComponentProps<typeof ShadcnAlertDialogHeader>) {
  return <ShadcnAlertDialogHeader {...props} className={cn('flex flex-col place-items-stretch gap-0 space-y-2 sm:text-left', props.className)} />
}

const ACTION_SIZE = 'h-10 max-sm:h-11'

type ButtonLook = Pick<ComponentProps<typeof Button>, 'variant'>

// Not upstream's Action and Cancel: they put shadcn's own Button around the
// primitive, and Slot joins the two class lists without merging them.
function AlertDialogAction({ variant, className, ...props }: ComponentProps<typeof AlertDialogPrimitive.Action> & ButtonLook) {
  return <Button asChild variant={variant} className={cn(ACTION_SIZE, className)}><AlertDialogPrimitive.Action {...props} /></Button>
}

function AlertDialogCancel({ variant, className, ...props }: ComponentProps<typeof AlertDialogPrimitive.Cancel> & ButtonLook) {
  return <Button asChild variant={variant ?? 'outline'} className={cn(ACTION_SIZE, className)}><AlertDialogPrimitive.Cancel {...props} /></Button>
}

/** A rounded group of `AlertDialogChoice` rows. */
function AlertDialogChoices(props: { children: ReactNode }) {
  return <div className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">{props.children}</div>
}

type ChoiceProps = Omit<ComponentProps<typeof AlertDialogPrimitive.Action>, 'children'> & {
  label: string
  /** What the choice affects, under its label. */
  hint?: string
  destructive?: boolean
}

/**
 * One choice in a delete or remove dialog. The label alone is the accessible
 * name; the hint is its description.
 */
function AlertDialogChoice({ label, hint, destructive, ...props }: ChoiceProps) {
  const id = useId()
  return (
    <AlertDialogPrimitive.Action
      {...props}
      aria-labelledby={`${id}-label`}
      aria-describedby={hint ? `${id}-hint` : undefined}
      className="flex min-h-11 w-full flex-col justify-center gap-0.5 px-4 py-2.5 text-left hover-layer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      <span id={`${id}-label`} className={cn('text-[0.9375rem] font-semibold', destructive && 'text-destructive-text')}>{label}</span>
      {hint && <span id={`${id}-hint`} className="text-[0.8125rem] text-muted-foreground">{hint}</span>}
    </AlertDialogPrimitive.Action>
  )
}

export { ConfirmDialogContent, AlertDialogHeader, AlertDialogAction, AlertDialogCancel, AlertDialogChoices, AlertDialogChoice }
