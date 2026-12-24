/**
 * Asks whether to move the entries kept on this device into a folder that was
 * just connected.
 *
 * Every connect path navigates away as soon as it has a vault, so the question
 * is mounted by the root route (`routes/-deviceMoveOffer.tsx`), above whichever
 * screen connected it. `settings/` can't import `routes/`, hence a root leaf,
 * like `autoSaveFlushPort.ts`.
 */
let offer: ((toVaultId: string) => Promise<void>) | null = null

export function registerDeviceMoveOffer(fn: ((toVaultId: string) => Promise<void>) | null): void {
  offer = fn
}

/**
 * Resolves once the question is answered, and at once when there is nothing to
 * ask. Show the connection's own toast after it: a toast behind the dialog
 * can't be clicked, and may be gone before the dialog is.
 */
export async function offerDeviceMove(toVaultId: string): Promise<void> {
  await offer?.(toVaultId)
}
