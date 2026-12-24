import type { EntryKey } from '@/fileIO'

// `__TSR_key` is short and random, so the prefix keeps it from colliding.
const storageKey = (draftId: string) => `meridian:draft-file:${draftId}`

/**
 * Remember which file a draft's first save created. Parsing derives new item
 * ids on reload, so the id stamped on the item can't find it again; this can.
 * `sessionStorage` is per tab and survives a reload.
 */
export function rememberDraftFile(draftId: string, key: EntryKey): void {
  try { sessionStorage.setItem(storageKey(draftId), key) } catch { /* saving must not depend on it */ }
}

/** The file a draft created before the page reloaded, if one was remembered. */
export function recalledDraftFile(draftId: string): EntryKey | undefined {
  try { return (sessionStorage.getItem(storageKey(draftId)) as EntryKey | null) ?? undefined } catch { return undefined }
}
