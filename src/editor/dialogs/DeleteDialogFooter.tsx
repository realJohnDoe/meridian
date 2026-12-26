import { Archive, Trash2 } from 'lucide-react'
import { AlertDialogFooter } from '@/components/ui/alert-dialog'
import { AlertDialogAction, AlertDialogCancel } from '@/components/primitives/alert-dialog'

interface Props {
  onClose: () => void
  /** Omitted by `SeriesDeleteDialog`, whose scope buttons are the delete actions. */
  onDelete?: () => void
  deleteLabel?: string
  onArchive?: () => void
  archiveLabel?: string
}

/**
 * Shared footer for the delete dialogs. Archive is outlined, like Cancel: a
 * real alternative to deleting, but not the primary action. `AlertDialogAction`
 * bakes in the `default` variant, and `outline` sets no text color to replace
 * its `text-primary-foreground`, hence the explicit `text-foreground`.
 */
export default function DeleteDialogFooter(props: Props) {
  const { onClose, onDelete, onArchive } = props
  return (
    <AlertDialogFooter>
      <AlertDialogCancel onClick={onClose}>Cancel</AlertDialogCancel>
      {onArchive && (
        <AlertDialogAction
          variant="outline"
          className="gap-1.5"
          onClick={onArchive}
        >
          <Archive size={13} />
          {props.archiveLabel ?? 'Archive instead'}
        </AlertDialogAction>
      )}
      {onDelete && (
        <AlertDialogAction
          variant="destructive"
          className="gap-1.5"
          onClick={onDelete}
        >
          <Trash2 size={13} />
          {props.deleteLabel ?? 'Delete'}
        </AlertDialogAction>
      )}
    </AlertDialogFooter>
  )
}
