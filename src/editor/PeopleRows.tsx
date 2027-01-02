import { useId, useRef } from 'react'
import { Users, X } from 'lucide-react'
import { IconButton } from '@/components/primitives/icon-button'
import { Input } from '@/components/primitives/input'
import { cn } from '@/lib/cn'
import type { MeanwhileGroup } from '@/types'
import { PersonChips, PersonPicker } from './ParticipantsRow'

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
  /** What the participants themselves do: heads their chips once there is a group. */
  title:           string
  participants:    string[]
  meanwhile:       MeanwhileGroup[]
  allParticipants: string[]
  /** Whether to offer a new group. Existing ones show either way. */
  canAddGroup:     boolean
  onChange:        (patch: { participants?: string[]; meanwhile?: MeanwhileGroup[] }) => void
  /** A group title being typed, so saved on the autosave debounce. */
  onTitleChange:   (meanwhile: MeanwhileGroup[]) => void
}

/**
 * One list of who does what: the participants under the entry's title, then
 * each `meanwhile` group under its own. Without groups it is a single row.
 */
export default function PeopleRows({ title, participants, meanwhile, allParticipants, canAddGroup, onChange, onTitleChange }: Props) {
  const mainRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const split = meanwhile.length > 0
  const grouped = meanwhile.flatMap(g => g.participants)
  const placed = [...participants, ...grouped]
  const withGroup = (i: number, group: MeanwhileGroup) => meanwhile.map((g, j) => j === i ? group : g)

  function removeGroup(i: number) {
    // The row holding the focus is about to go; "+ person" above it stays.
    Array.from(mainRef.current?.querySelectorAll('button') ?? []).at(-1)?.focus()
    onChange({ meanwhile: meanwhile.filter((_, j) => j !== i) })
  }

  return (
    <div className="flex items-start gap-2">
      <Users size={19} className={cn('shrink-0 text-muted-foreground', split ? 'mt-0.5' : 'mt-1.5')} />
      {/* Only classes change with `split`, so "+ meanwhile…" keeps the focus
          when its first group appears. */}
      <div className={cn('min-w-0 flex-1', !split && 'flex flex-wrap items-center gap-2')}>
        {split && <div id={titleId} className="mb-2 font-semibold break-words">{title}</div>}
        <div
          ref={mainRef}
          className={split ? 'flex flex-wrap items-center gap-2' : 'contents'}
          {...(split && { role: 'group', 'aria-labelledby': titleId })}
        >
          <PersonChips
            participants={participants}
            elsewhere={grouped}
            allParticipants={allParticipants}
            onChange={next => onChange({ participants: next })}
          />
        </div>
        {meanwhile.map((g, i) => (
          // eslint-disable-next-line @eslint-react/no-array-index-key -- groups have no id, and no row holds state of its own
          <div key={i} role="group" aria-label={`Meanwhile group ${i + 1}`} className="mt-2">
            <div className="flex items-center gap-1">
              <span className="text-sm text-muted-foreground shrink-0">meanwhile</span>
              <Input
                variant="ghost"
                className="h-11 min-w-0 flex-1 px-1 font-semibold placeholder:font-normal"
                placeholder="what (optional)"
                aria-label="What this group does"
                value={g.title ?? ''}
                onChange={e => onTitleChange(withGroup(i, patchGroup(g, { title: e.target.value })))}
              />
              <IconButton variant="ghost" className="text-muted-foreground" label={`Remove Meanwhile group ${i + 1}`} onClick={() => removeGroup(i)}>
                <X size={14} />
              </IconButton>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <PersonChips
                participants={g.participants}
                elsewhere={placed}
                allParticipants={allParticipants}
                onChange={next => {
                  if (next.length === 0) removeGroup(i)
                  else onChange({ meanwhile: withGroup(i, patchGroup(g, { participants: next })) })
                }}
              />
            </div>
          </div>
        ))}
        {canAddGroup && (
          <div className={cn(split && 'mt-3.5')}>
            <PersonPicker
              label="meanwhile…"
              title="Meanwhile…"
              hint="What others are doing at the same time, e.g. Sam: picks up Mia."
              placed={placed}
              allParticipants={allParticipants}
              onPick={name => onChange({ meanwhile: [...meanwhile, { participants: [name] }] })}
            />
          </div>
        )}
      </div>
    </div>
  )
}
