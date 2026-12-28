import { Link } from '@tanstack/react-router'
import { Archive, ArchiveRestore } from 'lucide-react'
import { useStore } from '@/store'
import { archivedFate } from '@/model'
import type { FileMetadata } from '@/types'
import type { EntryKey } from '@/fileIO'
import { useToday } from '@/hooks'
import { fmtDeletion } from '@/format'
import { Notice } from '@/components/primitives/notice'
import { Button } from '@/components/primitives/button'
import { setEntryRetention } from './save'

interface Props {
  entryKey:    EntryKey
  root:        FileMetadata
  onUnarchive: () => void
}

/** Says an entry is archived and, when auto-delete has a say, when it goes, with the button to keep it. */
export default function ArchivedBanner({ entryKey, root, onUnarchive }: Props) {
  const vault = useStore(s => s.vaults.find(v => v.id === root.vaultId))
  const today = useToday()
  const fate = archivedFate(root, vault?.deleteAfterDays)
  const kept = fate === 'kept'

  return (
    <Notice
      tone="warning"
      icon={Archive}
      className="mb-3"
      action={
        <span className="flex items-center">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={onUnarchive}>
            <ArchiveRestore className="size-3.5 stroke-[1.7]" />
            Unarchive
          </Button>
          {fate && (
            <Button variant="ghost" size="sm" onClick={() => setEntryRetention(entryKey, !kept)}>
              {kept ? 'Undo' : 'Keep'}
            </Button>
          )}
        </span>
      }
    >
      {kept ? 'Archived. Kept, won\'t be deleted.'
        : fate ? `Archived. ${fmtDeletion(fate, today)}.`
        : <>
            Archived — hidden from the calendar and search.
            {vault && (
              <> Find it under Settings →{' '}
                <Link to="/settings/vault/$vaultId" params={{ vaultId: vault.id }} className="underline">
                  {vault.name}
                </Link>
              </>
            )}
          </>}
    </Notice>
  )
}
