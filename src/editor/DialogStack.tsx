import RepeatDialog from './dialogs/RepeatDialog'
import { DatePickerDialog } from '@/pickers'
import DeleteDialog from './dialogs/DeleteDialog'
import SeriesDeleteDialog from './dialogs/SeriesDeleteDialog'
import PriorityDrawer from './dialogs/PriorityDrawer'
import TimePickerDialog from './dialogs/TimePickerDialog'
import DurationDialog from './dialogs/DurationDialog'
import { repeatUntil } from '@/model'
import { itemTypeOf, type EntryState } from './state'
import type { DialogHandlers } from './useEntryEditor'

interface Props {
  entry: EntryState
  handlers: DialogHandlers
}

export default function DialogStack({ entry, handlers }: Props) {
  const {
    activeDialog, pendingDelete, seriesSheetConfig,
    onClose, onDateConfirm, onDateRemove, onPriority,
    onTimeConfirm, onTimeRemove, onDurConfirm, onDurRemove,
    onRepeatConfirm, onRepeatRemove, onSeriesClose, onDeleteClose,
    pendingLoss, onLossClose,
  } = handlers
  return (
    <>
      <DatePickerDialog
        open={activeDialog === 'dlgSched'}
        initialDate={entry.scheduled?.date || ''}
        // A pattern can't start after its own end — the `until` a split wrote
        // onto the earlier leg is the usual one (see `startsAfterEnd`).
        max={repeatUntil(entry.repeat)}
        onConfirm={onDateConfirm}
        onRemove={entry.scheduled ? onDateRemove : undefined}
        onClose={onClose}
      />

      <PriorityDrawer
        open={activeDialog === 'dlgPriority'}
        value={entry.priority}
        onSelect={onPriority}
        onClose={onClose}
      />

      <TimePickerDialog
        open={activeDialog === 'dlgTime'}
        value={entry.scheduled?.time || ''}
        onConfirm={onTimeConfirm}
        onRemove={entry.scheduled?.time ? onTimeRemove : undefined}
        onClose={onClose}
      />

      <DurationDialog
        open={activeDialog === 'dlgDur'}
        value={entry.duration || ''}
        scheduled={entry.scheduled}
        itemType={itemTypeOf(entry)}
        onConfirm={onDurConfirm}
        onRemove={onDurRemove}
        onClose={onClose}
      />

      <RepeatDialog
        open={activeDialog === 'dlgRepeat'}
        scheduled={entry.scheduled}
        tracked={entry.tracked}
        itemType={itemTypeOf(entry)}
        repeat={entry.repeat}
        onConfirm={onRepeatConfirm}
        onRemove={onRepeatRemove}
        onClose={onClose}
      />

      <SeriesDeleteDialog
        config={seriesSheetConfig}
        onClose={onSeriesClose}
      />

      <DeleteDialog
        open={!!pendingDelete}
        title={pendingDelete?.title ?? ''}
        confirmHint="You can undo this right after."
        onConfirm={() => pendingDelete?.onConfirm()}
        onArchive={() => pendingDelete?.onArchive()}
        onClose={onDeleteClose}
      />
      <DeleteDialog
        open={!!pendingLoss}
        title={pendingLoss?.title ?? ''}
        heading={pendingLoss?.kind === 'change' ? 'Change repeat' : 'Remove repeat'}
        description={
          <>
            {pendingLoss?.kind === 'change'
              ? <>Change how &ldquo;{pendingLoss.title}&rdquo; repeats?{' '}</>
              : <>Stop &ldquo;{pendingLoss?.title}&rdquo; repeating?{' '}</>}
            {pendingLoss?.lost === 1
              ? 'Its 1 changed occurrence'
              : `Its ${pendingLoss?.lost ?? 0} changed occurrences`}
            {pendingLoss?.kind === 'change' ? ' on days it no longer repeats' : ''} will be deleted.
            {pendingLoss?.stays && ` ${pendingLoss.stays}`}
          </>
        }
        confirmLabel={pendingLoss?.kind === 'change' ? 'Change repeat' : 'Remove repeat'}
        confirmHint={pendingLoss?.kind === 'change' ? 'This cannot be undone.' : 'You can undo this right after.'}
        onConfirm={() => pendingLoss?.onConfirm()}
        onClose={onLossClose}
      />
    </>
  )
}
