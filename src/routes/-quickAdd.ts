import { useCallback, useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { flashEntry, isHiddenByFilter, showHiddenOcc } from '@/calendar'
import type { RouteSeed } from '@/entryRoute'
import { keyVaultId, type EntryKey } from '@/fileIO'
import { fileEntries, namesEntry } from '@/fileOccurrence'
import { fmtDay, sameDay } from '@/format'
import { useOpenEntry } from '@/hooks'
import { addDate, expandRange, fmtISO, formatHHMM, parseDateString, undoToggleDone } from '@/model'
import { addEntry, liveDefaultLists, newEntryVault } from '@/newEntry'
import { holdWhileFocused } from '@/occurrenceActions'
import { lastWrite } from '@/persistencePort'
import { useStore } from '@/store'
import { getFom, getSnapshot } from '@/storeBridge'
import { commitNext } from '@/storeCommit'
import type { Occurrence } from '@/types'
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

/** An entry the text names, and the date it would be given. */
export interface ExistingMatch { occ: Occurrence; date: string; time: string | null }

/**
 * The entry titled `title` that a new entry from `seed` would duplicate, if it
 * is one that can take another date: not a note, not from a subscription, and
 * not already on that day. Pass '' while search is closed.
 */
export function useExistingMatch(title: string, seed: RouteSeed): ExistingMatch | null {
  const roots = useStore(s => s.roots)
  const entries = useStore(s => s.entries)
  const vaults = useStore(s => s.vaults)
  const loading = useStore(s => s.vaultLoading)
  const { itemType, date: seedDate, time: seedTime, vault } = seed
  return useMemo(() => {
    if (!title || loading || itemType === 'note' || seedDate === null) return null
    const preferred = newEntryVault(vault)
    const occ = fileEntries(roots)
      .filter(e => namesEntry(title, e.title))
      // `getFom`, here only: building it during the top bar's first render would delay that.
      .flatMap(e => getFom().get(e.entryKey) ?? [])
      .filter(o => (o.date || o.metadata.done !== undefined)
        && vaults.find(v => v.id === keyVaultId(o.entryKey))?.kind !== 'ical')
      .sort((a, b) => Number(keyVaultId(b.entryKey) === preferred) - Number(keyVaultId(a.entryKey) === preferred))[0]
    if (!occ) return null
    const date = seedDate ?? fmtISO(new Date())
    const day = parseDateString(date)
    if (!day) return null
    const next = new Date(day)
    next.setDate(next.getDate() + 1)
    const there = expandRange(entries.get(occ.entryKey)!.items, roots, day, next)
    if (there.some(o => !seedTime || o.time === seedTime)) return null
    return { occ, date, time: seedTime ?? occ.time ?? null }
  }, [title, loading, itemType, seedDate, seedTime, vault, roots, entries, vaults])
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
 * Creates an entry, or gives an existing one another date, without leaving the
 * screen: its card lights up and a toast says what happened, with Undo and Open
 * — or Show, when the view filter hides it.
 *
 * `quickAdd` returns false, having created nothing, when only the form can
 * handle it: while the vaults are still loading (the default vault and the
 * taken slugs aren't known yet) or when there is no vault to create in.
 */
export function useQuickAdd() {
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

  /** The toast for a write to `key`; `message` is told whether it was stored. */
  const announce = useCallback((
    key: EntryKey, find: () => Occurrence | undefined, message: (saved: boolean) => string,
    undo: () => void, onPickDay?: (key: EntryKey) => void,
  ) => {
    flashEntry(key)
    // A sandbox entry is never stored, so it isn't "saved". A write that failed
    // has its own error toast.
    const sandbox = useStore.getState().syncByVault.get(keyVaultId(key))?.readOnly
    void lastWrite(key).then(saved => {
      const closers = closersRef.current
      const occ = find()
      if ((!saved && !sandbox) || !closers || !occ) return

      const hidden = isHiddenByFilter(occ)
      const hint = useStore.getState().vaults.some(v => v.id === keyVaultId(key) && v.kind === 'device')
        && !localStorage.getItem(DEVICE_HINT_KEY)
      const text = message(saved)
      let id: string | number | undefined
      const settle = () => { release(); closers.delete(close) }
      const close = () => { settle(); toast.dismiss(id) }
      const release = holdWhileFocused(duration => {
        id = toast(hidden ? `${text}. Hidden by your filter` : text, {
          id,
          duration,
          description: hint ? 'Kept only in this browser until you connect a folder.' : undefined,
          cancel: { label: 'Undo', onClick: () => { settle(); undo() } },
          action: hidden
            ? { label: 'Show', onClick: () => { settle(); showHiddenOcc(occ); flashEntry(key) } }
            : onPickDay
              ? { label: 'Pick a day', onClick: () => { settle(); onPickDay(key) } }
              : { label: 'Open', onClick: () => { settle(); void openEntry(find() ?? occ) } },
          onDismiss: settle,
          onAutoClose: settle,
        })
      })
      closers.add(close)
      if (hint) localStorage.setItem(DEVICE_HINT_KEY, '1')
    })
  }, [openEntry])

  const quickAdd = useCallback((title: string, seed: RouteSeed, onPickDay?: (key: EntryKey) => void): boolean => {
    const added = useStore.getState().vaultLoading ? null : addEntry(title, seed)
    if (!added) return false
    const { key, lists, undo } = added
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
    announce(key, () => getFom().get(key), saved => `${saved ? 'Saved' : 'Added'} ${quoted(title)} to ${where}`, undo, onPickDay)
    return true
  }, [announce])

  const addToExisting = useCallback(({ occ, date, time }: ExistingMatch) => {
    const key = occ.entryKey
    const data = getSnapshot()
    const next = addDate(data, occ, date, time)
    const before = data.entries.get(key)
    const after = next.entries.get(key)
    if (!before || !after) return
    commitNext(next, [key])
    const added = after.items.find(i => !before.items.includes(i))
    const day = parseDateString(date)!
    const end = new Date(day)
    end.setDate(end.getDate() + 1)
    announce(
      key,
      () => expandRange(getSnapshot().entries.get(key)?.items ?? [], useStore.getState().roots, day, end).find(o => o.id === added?.id),
      () => `Added ${destination({ date, time: time ?? undefined }, useStore.getState().localePrefs.hour12)} to ${quoted(occ.metadata.title)}`,
      // Takes back the one item this wrote, as it does for a tick.
      () => { commitNext(undoToggleDone(getSnapshot(), before, after), [key]) },
    )
  }, [announce])

  return { quickAdd, addToExisting }
}
