import { useMemo } from 'react'
import { useStore, vaultLayer } from '@/store'
import { DEVICE_REF } from '@/vaultRef'
import type { VaultRef } from '@/vaultRef'

/**
 * The vaults worth telling apart in the calendar: all of them, except the
 * device vault while it is empty. The app registers that one by itself, so
 * counting it would label every card for someone who only has one other vault.
 */
export function useVaultsInView(): VaultRef[] {
  const vaults      = useStore(s => s.vaults)
  const deviceEmpty = useStore(s => vaultLayer(s.entries, DEVICE_REF.id).size === 0)
  return useMemo(
    () => deviceEmpty ? vaults.filter(v => v.kind !== 'device') : vaults,
    [vaults, deviceEmpty],
  )
}
