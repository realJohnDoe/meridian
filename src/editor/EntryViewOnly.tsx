import { useRef } from 'react'
import type { EditorView } from '@codemirror/view'
import { useNavigate } from '@tanstack/react-router'
import { MapPin, Link2, User, Users } from 'lucide-react'
import type { Occurrence, Roots, StoreItem } from '@/types'
import type { VaultRef } from '@/vaultRef'
import { Badge } from '@/components/primitives/badge'
import { VaultChip } from '@/components'
import EntryBody from './EntryBody'
import { isSafeUrl } from './urlSafety'
import { fmtT, parseDateString } from '@/model'
import { fmtShort, formatDurationChip, fmtDuration } from '@/format'
import { useStore } from '@/store'
import { resolveWikilink } from '@/wikilinks'
import { newEntryRoute, keyRoute } from '@/entryRoute'

interface Props {
  occ:   Occurrence
  vault: VaultRef
  items: StoreItem[]
  roots: Roots
}

function extraString(extra: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = extra?.[key]
  return typeof value === 'string' ? value : undefined
}

/** The read-only counterpart of `readAttendees` in icsToEntries.ts — an invite
 *  roster, not `participants`, so it renders separately from the participant
 *  chips above rather than merging into them. */
function extraStringArray(extra: Record<string, unknown> | undefined, key: string): string[] {
  const value = extra?.[key]
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/**
 * The plain, non-editable entry view for a `view-only` vault (an iCal
 * subscription — see hooks/useEntryAccess). There is no source to write back
 * to, so this offers nothing to press: no type toggle, no property chips, no
 * delete button, no vault picker. `EntryEditor` stays exactly as it is for
 * every other vault kind, including the Tutorial sandbox.
 *
 * `EntryBody` is reused rather than rebuilt: `markdownLivePreview` already
 * renders formatting on every line with no cursor, so its read-only
 * configuration renders the markdown *better* than the editable one, and
 * wikilink navigation keeps working for free — only text edits are blocked.
 */
export default function EntryViewOnly({ occ, vault, items, roots }: Props) {
  const hour12   = useStore(s => s.localePrefs.hour12)
  const navigate = useNavigate()
  const viewRef  = useRef<EditorView | null>(null)

  const { title, participants, meanwhile, duration, extra } = occ.metadata
  const location  = extraString(extra, 'location')
  const url       = extraString(extra, 'url')
  const organizer = extraString(extra, 'organizer')
  const attendees = extraStringArray(extra, 'attendees')

  const dateBadge = (() => {
    const d = parseDateString(occ.date)
    return d ? fmtShort(d) : occ.date
  })()
  const timeBadge = fmtT(occ.time, hour12)
  const durationBadge = duration
    ? (occ.time ? formatDurationChip(duration, { date: occ.date, time: occ.time }, hour12) : fmtDuration(duration))
    : null

  // Resolved inside this entry's own vault, same as the editable path — a
  // bare `[[slug]]` in a file means that vault's slug, never another vault's.
  const handleOpenWikilink = (ref: string) => {
    const target = resolveWikilink(ref, roots, vault.id)
    if (!target) { void navigate(newEntryRoute(ref)); return }
    void navigate(keyRoute(target))
  }

  return (
    <section className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 overflow-y-auto [-webkit-overflow-scrolling:touch]"><div className="px-3.5 pt-4.5 pb-30 lg:max-w-3xl lg:mx-auto">

        <div className="flex items-start gap-2.5 mb-3">
          <div className="flex-1 min-w-0">
            <p className="font-heading text-[1.75rem] font-semibold text-foreground leading-tight">{title}</p>
            <div className="flex items-center gap-2.5 mt-1 min-w-0">
              <VaultChip vaultId={vault.id} />
            </div>
          </div>
        </div>

        <div className="flex gap-2 flex-wrap mb-4">
          {dateBadge && <Badge variant="pillSet">{dateBadge}</Badge>}
          {timeBadge && <Badge variant="pillSet">{timeBadge}</Badge>}
          {durationBadge && <Badge variant="pillSet">{durationBadge}</Badge>}
          {!meanwhile?.length && participants.map(p => <Badge key={p} variant="pillSet">{p}</Badge>)}
        </div>

        {!!meanwhile?.length && (
          <div className="flex items-start gap-2 mb-4 text-sm">
            <Users size={19} className="shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1 flex flex-col gap-3">
              {[{ title, participants }, ...meanwhile].map((g, i) => (
                // eslint-disable-next-line @eslint-react/no-array-index-key -- a static list whose rows may repeat
                <div key={i} className="break-words">
                  <p className="mb-1.5">
                    {i > 0 && <span className="text-muted-foreground">meanwhile </span>}
                    <span className="font-semibold text-foreground">{g.title}</span>
                  </p>
                  <div className="flex gap-2 flex-wrap">
                    {g.participants.map(p => <Badge key={p} variant="pillSet">{p}</Badge>)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(location || url || organizer || attendees.length > 0) && (
          <div className="flex flex-col gap-1.5 mb-4 text-sm text-muted-foreground">
            {location && (
              <span className="flex items-center gap-1.5"><MapPin size={13} className="shrink-0" />{location}</span>
            )}
            {url && (isSafeUrl(url) ? (
              <a href={url} target="_blank" rel="noreferrer"
                className="flex items-center gap-1.5 w-fit text-primary-text hover:underline">
                <Link2 size={13} className="shrink-0" />{url}
              </a>
            ) : (
              <span className="flex items-center gap-1.5">
                <Link2 size={13} className="shrink-0" />{url}
              </span>
            ))}
            {organizer && (
              <span className="flex items-center gap-1.5"><User size={13} className="shrink-0" />{organizer}</span>
            )}
            {attendees.length > 0 && (
              <span className="flex items-start gap-1.5">
                <Users size={13} className="shrink-0 mt-px" />
                {attendees.join(', ')}
              </span>
            )}
          </div>
        )}

        <EntryBody
          body={occ.metadata.body ?? ''}
          roots={roots}
          vaultId={vault.id}
          items={items}
          viewRef={viewRef}
          onOpenWikilink={handleOpenWikilink}
          readOnly
        />

      </div></div>
    </section>
  )
}
