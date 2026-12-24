import { Suspense, useEffect, useState } from 'react'
import { registerDeviceMoveOffer } from '@/deviceMoveOfferPort'
import { getVaultLayer, getVaults } from '@/storeBridge'
import { DEVICE_REF, isFolderVault } from '@/vaultRef'
import { lazyChunk } from './-lazyChunk'

// Every path that asks has already loaded the settings chunk.
const DeviceMoveDialog = lazyChunk(() => import('@/settings').then(m => m.DeviceMoveDialog))

/** The question behind `offerDeviceMove`. A subscription takes no entries, so it never asks. */
export function DeviceMoveOffer() {
  const [offer, setOffer] = useState<{ toVaultId: string; answered: () => void } | null>(null)

  useEffect(() => {
    registerDeviceMoveOffer(toVaultId => new Promise(answered => {
      const asks = isFolderVault(getVaults().find(v => v.id === toVaultId)) && getVaultLayer(DEVICE_REF.id).size > 0
      if (asks) setOffer({ toVaultId, answered })
      else answered()
    }))
    return () => { registerDeviceMoveOffer(null) }
  }, [])

  if (!offer) return null
  return (
    <Suspense fallback={null}>
      <DeviceMoveDialog toVaultId={offer.toVaultId} onClose={() => { setOffer(null); offer.answered() }} />
    </Suspense>
  )
}
