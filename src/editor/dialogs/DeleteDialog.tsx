import type { ReactNode } from 'react'
import { AlertDialog, AlertDialogDescription, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { ConfirmDialogContent, AlertDialogCancel, AlertDialogChoice, AlertDialogChoices, AlertDialogHeader } from '@/components/primitives/alert-dialog'
import ArchiveChoice from './ArchiveChoice'

interface Props {
  open: boolean
  /** Display name of the item being deleted */
  title: string
  onConfirm: () => void
  onClose: () => void
  /**
   * Overrides the heading and body for a destructive action that has no undo
   * path of its own — removing a repeat, which deletes the series' changed
   * occurrences along with the rule and is asked about plainly ("cannot be
   * undone") because nothing here reverts it. The default body below makes no
   * such promise: `onConfirm` for a plain delete goes through an undo toast
   * (see `deleteNode`/`occurrenceActions.ts`), so there is nothing to warn
   * away from — Archive is offered as a real alternative, not a safety net.
   */
  heading?: string
  description?: ReactNode
  confirmLabel?: string
  confirmHint?: string
  /** Archives the entry instead of deleting it. */
  onArchive?: () => void
}

export default function DeleteDialog({ open, title, onConfirm, onClose, onArchive, heading, description, confirmLabel, confirmHint }: Props) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <ConfirmDialogContent>
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>{heading ?? <>Delete &ldquo;{title}&rdquo;</>}</AlertDialogTitle>
          <AlertDialogDescription className={description ? undefined : 'sr-only'}>
            {description ?? 'Delete or archive this entry.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogChoices>
          <AlertDialogChoice
            destructive
            label={confirmLabel ?? 'Delete'}
            hint={confirmHint}
            onClick={() => { onConfirm(); onClose() }}
          />
        </AlertDialogChoices>
        {onArchive && <ArchiveChoice onClick={() => { onArchive(); onClose() }} />}
        <AlertDialogCancel variant="ghost" onClick={onClose}>Cancel</AlertDialogCancel>
      </ConfirmDialogContent>
    </AlertDialog>
  )
}
