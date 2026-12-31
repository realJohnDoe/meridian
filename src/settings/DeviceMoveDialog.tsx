import { useState } from 'react'
import { toast } from 'sonner'
import { ArrowRightLeft } from 'lucide-react'
import { AlertDialog, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { ConfirmDialogContent, AlertDialogAction, AlertDialogCancel, AlertDialogHeader } from '@/components/primitives/alert-dialog'
import { VaultChip } from '@/components'
import { moveDeviceEntries } from '@/occurrenceActions'
import { useStore } from '@/store'
import { getVaultLayer } from '@/storeBridge'
import { DEVICE_REF } from '@/vaultRef'

interface Props {
  toVaultId: string
  /** Set to let the user choose another folder. */
  onTargetChange?: (vaultId: string) => void
  /** Answered either way: the move is over, or the entries stay. */
  onClose: () => void
}

/** Asks whether to move every entry on this device into a folder, and does it. */
export function DeviceMoveDialog({ toVaultId, onTargetChange, onClose }: Props) {
  const vault = useStore(s => s.vaults.find(v => v.id === toVaultId))
  // As of when it was asked: the move itself empties the vault under the open dialog.
  const [count]  = useState(() => getVaultLayer(DEVICE_REF.id).size)
  const [moving, setMoving] = useState(false)
  const name = vault?.name ?? 'the folder'
  const one  = count === 1

  async function handleMove() {
    setMoving(true)
    const moved = await moveDeviceEntries(toVaultId)
    if (moved?.size) toast.success(`Moved ${moved.size} ${moved.size === 1 ? 'entry' : 'entries'} to ${name}.`)
    onClose()
  }

  return (
    <AlertDialog open onOpenChange={open => { if (!open && !moving) onClose() }}>
      <ConfirmDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Move your {one ? 'entry' : `${count} entries`} to {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {one ? 'It is' : 'They are'} only on this device now. In {name}, {one ? 'it becomes a file' : 'they become files'}
            {vault?.kind === 'github'
              ? `. Everyone with access to ${vault.github.owner}/${vault.github.repo} will see ${one ? 'it' : 'them'}.`
              : ' you own.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {onTargetChange && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-foreground">Move to</span>
            <VaultChip vaultId={toVaultId} onChange={onTargetChange} />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={moving}>Keep on this device</AlertDialogCancel>
          <AlertDialogAction
            className="gap-1.5"
            disabled={moving}
            // Stay open until the move is over, so nothing can be edited meanwhile.
            onClick={e => { e.preventDefault(); void handleMove() }}
          >
            <ArrowRightLeft size={13} />
            Move
          </AlertDialogAction>
        </AlertDialogFooter>
      </ConfirmDialogContent>
    </AlertDialog>
  )
}
