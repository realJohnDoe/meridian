import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { flashEntry, isHiddenByFilter, showHiddenOcc } from '@/calendar'
import type { RouteSeed } from '@/entryRoute'
import { keySlug, keyVaultId, slugToPath } from '@/fileIO'
import { useOpenEntry } from '@/hooks'
import { addEntry } from '@/newEntry'
import { holdWhileFocused } from '@/occurrenceActions'
import { lastWrite } from '@/persistencePort'
import { useStore } from '@/store'
import { getFom } from '@/storeBridge'

/**
 * Creates an entry without leaving the screen: its card lights up and a toast
 * names the file, with Undo and Open — or Show, when the view filter hides the
 * entry.
 *
 * Returns false, having created nothing, when only the form can handle it:
 * while the vaults are still loading (the default vault and the taken slugs
 * aren't known yet) or when there is no vault to create in.
 */
export function useQuickAdd(): (title: string, seed: RouteSeed) => boolean {
  const openEntry = useOpenEntry()

  // The toasts go with the screen: left up over the entry's editor, Undo would
  // delete what is being typed there. Null once the screen is gone.
  const closersRef = useRef<Set<() => void> | null>(null)
  useEffect(() => {
    const closers = new Set<() => void>()
    closersRef.current = closers
    return () => {
      closersRef.current = null
      closers.forEach(close => { close() })
    }
  }, [])

  return useCallback((title, seed) => {
    const added = useStore.getState().vaultLoading ? null : addEntry(title, seed)
    if (!added) return false
    const { key, undo } = added
    flashEntry(key)

    // A sandbox entry is never stored, so it isn't "saved". A write that failed
    // has its own error toast.
    const sandbox = useStore.getState().syncByVault.get(keyVaultId(key))?.readOnly
    void lastWrite(key).then(saved => {
      const closers = closersRef.current
      const occ = getFom().get(key)
      if ((!saved && !sandbox) || !closers || !occ) return

      const hidden = isHiddenByFilter(occ)
      const message = `${saved ? 'Saved' : 'Added'} as ${slugToPath(keySlug(key))}`
      let id: string | number | undefined
      const settle = () => { release(); closers.delete(close) }
      const close = () => { settle(); toast.dismiss(id) }
      const release = holdWhileFocused(duration => {
        id = toast(hidden ? `${message}. Hidden by your filter` : message, {
          id,
          duration,
          cancel: { label: 'Undo', onClick: () => { settle(); undo() } },
          action: hidden
            ? { label: 'Show', onClick: () => { settle(); showHiddenOcc(occ); flashEntry(key) } }
            : { label: 'Open', onClick: () => { settle(); void openEntry(getFom().get(key) ?? occ) } },
          onDismiss: settle,
          onAutoClose: settle,
        })
      })
      closers.add(close)
    })
    return true
  }, [openEntry])
}
