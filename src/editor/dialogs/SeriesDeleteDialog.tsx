import { AlertDialog, AlertDialogDescription, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { ConfirmDialogContent, AlertDialogCancel, AlertDialogChoice, AlertDialogChoices, AlertDialogHeader } from '@/components/primitives/alert-dialog'
import type { SeriesSheetConfig } from '@/editor/save'
import ArchiveChoice from './ArchiveChoice'

interface Props {
  config: SeriesSheetConfig | null
  onClose: () => void
}

/**
 * One tap per scope, no separate confirm: every option commits through an
 * undo toast (see `occurrenceActions.ts`), so a pick-then-confirm step would
 * guard against nothing.
 */
export default function SeriesDeleteDialog({ config, onClose }: Props) {
  return (
    <AlertDialog open={!!config} onOpenChange={(o) => !o && onClose()}>
      <ConfirmDialogContent>
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>{config?.title ?? 'Delete recurring event'}</AlertDialogTitle>
          <AlertDialogDescription className="sr-only">Choose what to delete.</AlertDialogDescription>
        </AlertDialogHeader>

        <AlertDialogChoices>
          {config?.options.map(opt => (
            <AlertDialogChoice
              key={opt.label}
              destructive
              label={opt.label}
              hint={opt.hint}
              onClick={() => { opt.onClick(); onClose() }}
            />
          ))}
        </AlertDialogChoices>

        {config?.onArchive && <ArchiveChoice onClick={() => { config.onArchive?.(); onClose() }} />}
        <AlertDialogCancel variant="ghost" onClick={onClose}>Cancel</AlertDialogCancel>
      </ConfirmDialogContent>
    </AlertDialog>
  )
}
