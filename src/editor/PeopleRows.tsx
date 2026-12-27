import { useRef } from 'react'
import { X } from 'lucide-react'
import { IconButton } from '@/components/primitives/icon-button'
import { Input } from '@/components/primitives/input'
import type { MeanwhileGroup } from '@/types'
import ParticipantsRow, { PersonPicker } from './ParticipantsRow'

/**
 * `group` with `patch` applied. A patched field drops its authored form from
 * `extra`, which would otherwise win on the next save.
 */
function patchGroup(group: MeanwhileGroup, patch: { title?: string; participants?: string[] }): MeanwhileGroup {
  const { extra, title, participants } = { ...group, ...patch }
  const kept = Object.entries(extra ?? {}).filter(([k]) => !(k in patch))
  return {
    ...(title?.trim() ? { title } : {}),
    participants,
    ...(kept.length > 0 ? { extra: Object.fromEntries(kept) } : {}),
  }
}

interface Props {
  participants:    string[]
  meanwhile:       MeanwhileGroup[]
  allParticipants: string[]
  /** Whether to offer a new group. Existing ones show either way. */
  canAddGroup:     boolean
  onChange:        (patch: { participants?: string[]; meanwhile?: MeanwhileGroup[] }) => void
  /** A group title being typed, so saved on the autosave debounce. */
  onTitleChange:   (meanwhile: MeanwhileGroup[]) => void
}

/** The participants, and under them a row per `meanwhile` group. */
export default function PeopleRows({ participants, meanwhile, allParticipants, canAddGroup, onChange, onTitleChange }: Props) {
  const mainRef = useRef<HTMLDivElement>(null)
  const grouped = meanwhile.flatMap(g => g.participants)
  const placed = [...participants, ...grouped]
  const withGroup = (i: number, group: MeanwhileGroup) => meanwhile.map((g, j) => j === i ? group : g)

  function removeGroup(i: number) {
    // The row holding the focus is about to go; "+ person" above it stays.
    Array.from(mainRef.current?.querySelectorAll('button') ?? []).at(-1)?.focus()
    onChange({ meanwhile: meanwhile.filter((_, j) => j !== i) })
  }

  return (
    <>
      <div ref={mainRef}>
        <ParticipantsRow
          participants={participants}
          elsewhere={grouped}
          allParticipants={allParticipants}
          onChange={next => onChange({ participants: next })}
        />
      </div>
      {meanwhile.map((g, i) => (
        // eslint-disable-next-line @eslint-react/no-array-index-key -- groups have no id, and no row holds state of its own
        <div key={i} role="group" aria-label={`Meanwhile group ${i + 1}`} className="mt-3.5 border-l-2 border-mark-event pl-3">
          <div className="flex items-center gap-1 mb-1">
            <span className="text-sm font-semibold text-muted-foreground shrink-0">Meanwhile</span>
            <Input
              variant="ghost"
              className="h-11 min-w-0 flex-1 px-1"
              placeholder="what (optional)"
              aria-label="What this group does"
              value={g.title ?? ''}
              onChange={e => onTitleChange(withGroup(i, patchGroup(g, { title: e.target.value })))}
            />
            <IconButton variant="ghost" className="text-muted-foreground" label={`Remove Meanwhile group ${i + 1}`} onClick={() => removeGroup(i)}>
              <X size={14} />
            </IconButton>
          </div>
          <ParticipantsRow
            participants={g.participants}
            elsewhere={placed}
            allParticipants={allParticipants}
            onChange={next => {
              if (next.length === 0) removeGroup(i)
              else onChange({ meanwhile: withGroup(i, patchGroup(g, { participants: next })) })
            }}
          />
        </div>
      ))}
      {canAddGroup && (
        <div className="mt-3.5">
          <PersonPicker
            label="meanwhile…"
            placed={placed}
            allParticipants={allParticipants}
            onPick={name => onChange({ meanwhile: [...meanwhile, { participants: [name] }] })}
          />
        </div>
      )}
    </>
  )
}
