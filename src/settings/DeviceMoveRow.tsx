import { useState } from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { Button } from '@/components/primitives/button'
import { useStore, vaultLayer } from '@/store'
import { DEVICE_REF, isFolderVault } from '@/vaultRef'
import { DeviceMoveDialog } from './DeviceMoveDialog'
import { SettingsRow } from './SettingsSection'

/** The device vault's "Move to a folder" row, for entries kept when a folder was connected. */
export function DeviceMoveRow() {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const hasEntries = useStore(s => vaultLayer(s.entries, DEVICE_REF.id).size > 0)
  const defaultVaultId = useStore(s => s.defaultVaultId)
  const folders = useStore(s => s.vaults).filter(isFolderVault)
  const target = folders.find(v => v.id === (picked ?? defaultVaultId)) ?? folders[0]

  if (!target || !hasEntries) return null
  return (
    <>
      <SettingsRow
        label="Move to a folder"
        description="Move all of these entries into a folder you connected. Links between them keep working."
        control={
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { setOpen(true) }}>
            <ArrowRightLeft className="size-3.5 stroke-[1.7]" />
            Move
          </Button>
        }
      />
      {open && <DeviceMoveDialog toVaultId={target.id} onTargetChange={setPicked} onClose={() => { setOpen(false) }} />}
    </>
  )
}
