import { Heart } from 'lucide-react'
import type { Occurrence } from '@/types'
import { OccurrenceCard } from '@/components'
import { Button } from '@/components/primitives/button'
import { hideParticipants, hideVaults } from '@/calendar'
import { fileEntries } from '@/fileOccurrence'
import { useFileOccurrenceMap } from '@/hooks'
import { useStore } from '@/store'

const MAX_RECENT = 5
const MAX_LISTS  = 8
const HEADING_CLS = 'px-1 pb-2 font-heading text-base font-semibold text-muted-foreground'

/** What search shows until something is typed: recently opened entries and the lists. */
export default function BeforeTyping({ onOpen }: { onOpen: (occ: Occurrence) => void }) {
  const roots              = useStore(s => s.roots)
  const backlinks          = useStore(s => s.backlinks)
  const recents            = useStore(s => s.recents)
  const favorites          = useStore(s => s.favorites)
  const hiddenVaultIds     = useStore(s => s.hiddenVaultIds)
  const hiddenParticipants = useStore(s => s.hiddenParticipants)
  const occByKey           = useFileOccurrenceMap()

  // `fileEntries` leaves out the archived ones.
  const entries = fileEntries(roots)
  const occs    = entries.flatMap(e => occByKey.get(e.entryKey) ?? [])
  // The entries as they are, not as the filter's people see them (`seenAs`).
  const visible = new Set(hideParticipants(hideVaults(occs, hiddenVaultIds), hiddenParticipants).map(o => o.entryKey))
  const shown   = new Map(occs.filter(o => visible.has(o.entryKey)).map(o => [o.entryKey, o]))
  const recent  = recents.flatMap(key => shown.get(key) ?? []).slice(0, MAX_RECENT)
  const rank    = (i: number) => i < 0 ? favorites.length : i
  const lists   = entries
    .flatMap(entry => {
      const occ = entry.items.length ? shown.get(entry.entryKey) : undefined
      return occ ? [{ ...entry, occ, favorite: rank(favorites.indexOf(entry.entryKey)) }] : []
    })
    .sort((a, b) => a.favorite - b.favorite || a.title.localeCompare(b.title))
    .slice(0, MAX_LISTS)

  return (
    <div className="flex flex-col gap-5 px-3.5 pt-4 pb-4">
      {recent.length > 0 && (
        <section aria-labelledby="search-recent">
          <h2 id="search-recent" className={HEADING_CLS}>Recently opened</h2>
          <div className="flex flex-col gap-1.5">
            {recent.map(occ => (
              <div key={occ.entryKey} className="rounded-xl bg-card [--row-bg:var(--card)]">
                <OccurrenceCard
                  occ={occ}
                  leadingIcon="kind"
                  showTime="badge"
                  showDate
                  plain
                  listedOn={(backlinks.get(occ.entryKey) ?? []).map(key => roots.get(key)?.title ?? key)}
                  onOpen={() => onOpen(occ)}
                  onToggleDone={() => {}}
                />
              </div>
            ))}
          </div>
        </section>
      )}
      {lists.length > 0 && (
        <section aria-labelledby="search-lists">
          <h2 id="search-lists" className={HEADING_CLS}>Your lists</h2>
          <div className="flex flex-wrap gap-2">
            {lists.map(list => (
              <Button key={list.entryKey} variant="outline" className="max-w-full rounded-full" onClick={() => onOpen(list.occ)}>
                {list.favorite < favorites.length && <Heart aria-label="Favorite" className="fill-current" />}
                <span className="truncate">{list.title}</span>
              </Button>
            ))}
          </div>
        </section>
      )}
      <p className="px-1 text-sm text-muted-foreground">Type to find an entry, or press Enter to add a new one.</p>
    </div>
  )
}
