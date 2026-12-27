import { Link, useNavigate } from '@tanstack/react-router'
import { CalendarDays } from 'lucide-react'
import { AgendaView, ListEmptyState } from '@/calendar'
import { Button } from '@/components/primitives/button'
import { useStore } from '@/store'
import { isFolderVault } from '@/vaultRef'
import type { Occurrence, EditScope } from '@/types'
import TutorialOffer from './-tutorialOffer'

/**
 * The agenda — or, when there is nothing at all to put between its week and
 * month rulers, a prompt to add or import something.
 */
export default function AgendaOrEmptyState({ onOpen }: { onOpen: (occ: Occurrence, scope?: EditScope) => void }) {
  const navigate = useNavigate()
  // No entries at all — not merely none in view or past the filter. A vault
  // that syncs counts only once it has: until then (a newly connected one, say)
  // having no entries says nothing about what it holds.
  const empty = useStore(s =>
    s.entries.size === 0 && s.unreadableFiles.size === 0 &&
    s.vaults.every(v => v.kind === 'example' || v.kind === 'device' || s.syncByVault.get(v.id)?.lastSyncedAt != null),
  )
  const vaultId = useStore(s => s.defaultVaultId)
  const hasFolder = useStore(s => s.vaults.some(isFolderVault))

  // The offer sits above the virtualized list, not in it, so rows keep their heights.
  if (!empty) return <><TutorialOffer /><AgendaView onOpen={onOpen} /></>

  return (
    <div className="flex-1 overflow-y-auto [-webkit-overflow-scrolling:touch]">
      <div className="pb-24 lg:max-w-3xl lg:mx-auto">
        <ListEmptyState
          Icon={CalendarDays}
          title="Your calendar is empty"
          hint={
            hasFolder
              ? 'Add a task, or import events from a calendar file.'
              : 'Add a task, which is kept on this device, or connect a folder to keep your entries as files you own.'
          }
          filtered={false}
        >
          {vaultId && (
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              <Button
                size="sm"
                onClick={() => void navigate({ to: '.' as const, search: (prev: Record<string, unknown>) => ({ ...prev, sq: '' }) })}
              >
                Add your first task
              </Button>
              <Button variant="outline" size="sm" asChild>
                {hasFolder
                  ? <Link to="/settings/vault/$vaultId" params={{ vaultId }}>Import .ics</Link>
                  : <Link to="/settings/vault/new">Connect a folder</Link>}
              </Button>
            </div>
          )}
        </ListEmptyState>
      </div>
    </div>
  )
}
