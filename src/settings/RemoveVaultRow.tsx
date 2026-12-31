import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/primitives/button'
import { Notice } from '@/components/primitives/notice'
import { AlertDialog, AlertDialogDescription, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { ConfirmDialogContent, AlertDialogCancel, AlertDialogChoice, AlertDialogChoices, AlertDialogHeader } from '@/components/primitives/alert-dialog'
import { removeVault, cacheDirtyCount } from '@/storage'
import type { VaultRef } from '@/vaultRef'
import { SettingsRow } from './SettingsSection'
import { vaultNoun } from './vaultSummary'

/** The "Remove folder/calendar/tutorial" row and its confirm dialog, which warns about unsynced changes. */
export function RemoveVaultRow({ vault }: { vault: VaultRef }) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [dirtyCount, setDirtyCount] = useState(0)

  async function handleRemoveClick() {
    setDirtyCount(await cacheDirtyCount(vault.id).catch(() => 0))
    setConfirmOpen(true)
  }

  return (
    <>
      <SettingsRow
        label={`Remove ${vaultNoun(vault)}`}
        description={
          vault.kind === 'example'
            ? 'Removes the Tutorial from this device. You can add it back anytime.'
            : vault.kind === 'ical'
              ? 'Removes this calendar from this device. The calendar itself is not affected.'
              : 'Removes this folder from this device. The original files are not affected.'
        }
        control={
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-destructive-text hover:bg-transparent hover-layer hover:text-destructive-text"
            onClick={handleRemoveClick}
          >
            <Trash2 className="size-3.5 stroke-[1.7]" />
            Remove
          </Button>
        }
      />
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <ConfirmDialogContent>
          <AlertDialogHeader className="text-left">
            <AlertDialogTitle>Remove &ldquo;{vault.name}&rdquo;</AlertDialogTitle>
            <AlertDialogDescription>
              Removes this {vaultNoun(vault)} from this device.
              {vault.kind === 'local' && ' Your files stay where they are.'}
              {vault.kind === 'github' && ' The GitHub repository itself is not affected.'}
              {vault.kind === 'ical' && ' The calendar itself is not affected — only this subscription to it.'}
              {vault.kind === 'example' && ' You can add it back anytime from here.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {dirtyCount > 0 && (
            <Notice tone="warning">
              {dirtyCount} unsynced {dirtyCount === 1 ? 'change has' : 'changes have'} not been backed up and will be lost.
            </Notice>
          )}
          <AlertDialogChoices>
            <AlertDialogChoice
              destructive
              label={`Remove ${vaultNoun(vault)}`}
              onClick={() => { setConfirmOpen(false); void removeVault(vault.id) }}
            />
          </AlertDialogChoices>
          <AlertDialogCancel variant="ghost">Cancel</AlertDialogCancel>
        </ConfirmDialogContent>
      </AlertDialog>
    </>
  )
}
