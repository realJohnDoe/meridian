import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { flashEntry, isHiddenByFilter, showHiddenOcc } from '@/calendar'
import type { RouteSeed } from '@/entryRoute'
import { keyVaultId, type EntryKey } from '@/fileIO'
import { fmtDay, sameDay } from '@/format'
import { useOpenEntry } from '@/hooks'
import { formatHHMM, parseDateString } from '@/model'
import { addEntry, liveDefaultLists, newEntryVault } from '@/newEntry'
import { holdWhileFocused } from '@/occurrenceActions'
import { lastWrite } from '@/persistencePort'
import { useStore } from '@/store'
import { getFom } from '@/storeBridge'
import { isFolderVault, type VaultRef } from '@/vaultRef'

/** Where an entry started from `seed` is filed, as the Create row and the toast name it. */
export function destination({ itemType, date, time }: RouteSeed, hour12: boolean): string {
  if (itemType === 'note') return 'Notes'
  if (date === null) return 'Unscheduled Tasks'
  const day = date ? parseDateString(date) : null
  const dayName = !day || sameDay(day, new Date()) ? 'today' : fmtDay(day)
  return time ? `${dayName}, ${formatHHMM(time, hour12)}` : dayName
}

/**
 * The name of the folder a new entry from `seed` is saved to, once there is more
 * than one folder to choose from; undefined while there is only one, so it
 * needn't be named. Counted as the editor's folder picker counts: subscriptions
 * and the Tutorial aren't folders.
 */
export function folderName(seed: RouteSeed, vaults: readonly VaultRef[]): string | undefined {
  if (vaults.filter(isFolderVault).length < 2) return undefined
  const id = newEntryVault(seed.vault)
  return vaults.find(v => v.id === id)?.name
}

const MAX_TITLE = 40
/** A folder name in the toast, cut short so a long one can't push Undo off a phone's screen. */
const MAX_FOLDER = 24

/** Set once the toast has said where device entries are kept, so it never says it again. */
const DEVICE_HINT_KEY = 'meridian_device_hint_shown'

/** The title as the toast names it: quoted, and cut short when long. */
function quoted(title: string): string {
  const t = title.trim()
  return `“${t.length > MAX_TITLE ? `${t.slice(0, MAX_TITLE - 1).trimEnd()}…` : t}”`
}

/**
 * Creates an entry without leaving the screen: its card lights up and a toast
 * says where it went, with Undo and Open — or Show, when the view filter hides the
 * entry.
 *
 * Returns false, having created nothing, when only the form can handle it:
 * while the vaults are still loading (the default vault and the taken slugs
 * aren't known yet) or when there is no vault to create in.
 */
export function useQuickAdd(): (title: string, seed: RouteSeed, onPickDay?: (key: EntryKey) => void) => boolean {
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

  return useCallback((title, seed, onPickDay) => {
    const added = useStore.getState().vaultLoading ? null : addEntry(title, seed)
    if (!added) return false
    const { key, lists, undo } = added
    flashEntry(key)
    const { roots, localePrefs, vaults } = useStore.getState()
    // Only the lists picked for this entry are named, not the vault's default ones.
    const defaults = liveDefaultLists(keyVaultId(key), roots)
    const [list, ...more] = lists.filter(k => !defaults.includes(k)).map(k => roots.get(k)!.title)
    const folder = folderName(seed, vaults)
    const where = [
      list && `${list}${more.length ? ` +${more.length}` : ''}`,
      destination(seed, localePrefs.hour12),
      folder && `in ${folder.length > MAX_FOLDER ? `${folder.slice(0, MAX_FOLDER - 1).trimEnd()}…` : folder}`,
    ].filter(Boolean).join(', ')

    // A sandbox entry is never stored, so it isn't "saved". A write that failed
    // has its own error toast.
    const sandbox = useStore.getState().syncByVault.get(keyVaultId(key))?.readOnly
    void lastWrite(key).then(saved => {
      const closers = closersRef.current
      const occ = getFom().get(key)
      if ((!saved && !sandbox) || !closers || !occ) return

      const hidden = isHiddenByFilter(occ)
      const hint = useStore.getState().vaults.some(v => v.id === keyVaultId(key) && v.kind === 'device')
        && !localStorage.getItem(DEVICE_HINT_KEY)
      const message = `${saved ? 'Saved' : 'Added'} ${quoted(title)} to ${where}`
      let id: string | number | undefined
      const settle = () => { release(); closers.delete(close) }
      const close = () => { settle(); toast.dismiss(id) }
      const release = holdWhileFocused(duration => {
        id = toast(hidden ? `${message}. Hidden by your filter` : message, {
          id,
          duration,
          description: hint ? 'Kept only in this browser until you connect a folder.' : undefined,
          cancel: { label: 'Undo', onClick: () => { settle(); undo() } },
          action: hidden
            ? { label: 'Show', onClick: () => { settle(); showHiddenOcc(occ); flashEntry(key) } }
            : onPickDay
              ? { label: 'Pick a day', onClick: () => { settle(); onPickDay(key) } }
              : { label: 'Open', onClick: () => { settle(); void openEntry(getFom().get(key) ?? occ) } },
          onDismiss: settle,
          onAutoClose: settle,
        })
      })
      closers.add(close)
      if (hint) localStorage.setItem(DEVICE_HINT_KEY, '1')
    })
    return true
  }, [openEntry])
}
