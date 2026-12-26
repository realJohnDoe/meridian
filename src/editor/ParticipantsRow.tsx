import { Users } from 'lucide-react'
import { AddChip, TagChip } from '@/components'
import { CommandGroup } from '@/components/ui/command'
import { CommandItem } from '@/components/primitives/command-item'
import { InlinePicker, NoSuggestions } from '@/pickers'

const EMPTY_PARTICIPANTS: string[] = []

interface Props {
  participants:     string[]
  onChange:         (next: string[]) => void
  allParticipants?: string[]
}

// `allParticipants` takes its default via `??` in the body rather than as a
// destructured-parameter default — that shape makes
// babel-plugin-react-compiler silently skip memoizing this component. See
// OccurrenceCard.tsx for the full rationale.
export default function ParticipantsRow(props: Props) {
  const { participants, onChange } = props
  const allParticipants = props.allParticipants ?? EMPTY_PARTICIPANTS
  const existing = new Set(participants.map(p => p.trim()))
  const canAddNew = (query: string) => query.trim().length > 0 && !existing.has(query.trim())

  function add(name: string) {
    const trimmed = name.trim()
    if (!trimmed || existing.has(trimmed)) return false
    onChange([...participants, trimmed])
    return true
  }

  function suggestions(query: string, close: () => void) {
    const q = query.trim().toLowerCase()
    const filtered = allParticipants.filter(p => !existing.has(p) && (!q || p.toLowerCase().includes(q)))
    const pick = (name: string) => { if (add(name)) close() }
    return (
      <>
        {!canAddNew(query) && !filtered.length && <NoSuggestions>No suggestions</NoSuggestions>}
        {/* An empty group would leave the listbox without the options ARIA requires. */}
        {(canAddNew(query) || filtered.length > 0) && <CommandGroup>
          {canAddNew(query) && (
            <CommandItem value="__new__" onSelect={() => pick(query)}>
              Add "{query.trim()}"
            </CommandItem>
          )}
          {filtered.map(p => (
            <CommandItem key={p} value={p} onSelect={() => pick(p)}>
              {p}
            </CommandItem>
          ))}
        </CommandGroup>}
      </>
    )
  }

  return (
    <div className="flex flex-wrap gap-1.5 items-center">
      <Users size={13} className="opacity-40 self-center" />
      {participants.map((p, i) => (
        <TagChip
          key={p}
          label={p.trim()}
          interactive
          onRemove={() => onChange(participants.filter((_, j) => j !== i))}
        />
      ))}
      <InlinePicker
        className="inline-block"
        trigger={open => <AddChip label="person" onClick={open} />}
        placeholder="Name…"
        inputClassName="flex items-center rounded-md"
        listClassName="w-48"
        // Enter adds the typed name, whatever is highlighted.
        onInputKeyDown={(e, query, close) => {
          if (e.key === 'Enter' && canAddNew(query)) {
            e.preventDefault()
            add(query)
            close()
          }
        }}
      >
        {suggestions}
      </InlinePicker>
    </div>
  )
}
