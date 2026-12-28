import { AlertDialogChoice, AlertDialogChoices } from '@/components/primitives/alert-dialog'

/** The non-destructive alternative in both delete dialogs, grouped apart from the deletes. */
export default function ArchiveChoice({ onClick }: { onClick: () => void }) {
  return (
    <AlertDialogChoices>
      <AlertDialogChoice label="Archive instead" hint="Hides the entry. Nothing is deleted." onClick={onClick} />
    </AlertDialogChoices>
  )
}
