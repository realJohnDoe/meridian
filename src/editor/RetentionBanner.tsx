import { useEffect, useState } from 'react'
import { useStore } from '@/store'
import { isEntryFinished } from '@/model'
import { isArchived } from '@/occView'
import { isFolderVault } from '@/vaultRef'
import { keyVaultId, type EntryKey } from '@/fileIO'
import { useToday } from '@/hooks'
import { fmtShort } from '@/format'
import { readArchiveDate } from '@/persistencePort'
import { Notice } from '@/components/primitives/notice'
import { Button } from '@/components/primitives/button'
import { setEntryRetention } from './save'

/** When a finished entry will be auto-archived, with the button to keep it. */
export default function RetentionBanner({ entryKey }: { entryKey: EntryKey }) {
  const entry = useStore(s => s.entries.get(entryKey))
  const vault = useStore(s => s.vaults.find(v => v.id === keyVaultId(entryKey)))
  const today = useToday()
  const days = vault?.retentionDays ?? 0
  const keep = entry?.root.retention === 'keep'
  const [due, setDue] = useState<{ date: number; passed: boolean } | null>(null)

  // Re-read on every change to the entry: each one restarts its age.
  useEffect(() => {
    if (days <= 0) return
    let stale = false
    void readArchiveDate(entryKey, days).then(date => {
      if (!stale) setDue(date === null ? null : { date, passed: date <= Date.now() })
    })
    return () => { stale = true }
  }, [entryKey, days, entry])

  if (!entry || !vault || !isFolderVault(vault) || isArchived(entry.root) || !isEntryFinished(entry.items, today)) return null
  if (!keep && (days <= 0 || !due)) return null

  return (
    <Notice
      tone="info"
      className="mb-3"
      action={
        <Button variant="ghost" size="sm" onClick={() => setEntryRetention(entryKey, !keep)}>
          {keep ? 'Undo' : 'Keep'}
        </Button>
      }
    >
      {keep ? 'Kept. Won\'t be archived automatically.'
        : due?.passed ? 'Archives at the next sync.'
        : due && `Archives on ${fmtShort(new Date(due.date))}.`}
    </Notice>
  )
}
