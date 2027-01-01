import { Plus, Users } from 'lucide-react'
import { AddChip, TagChip } from '@/components'
import { CommandGroup } from '@/components/ui/command'
import { CommandItem } from '@/components/primitives/command-item'
import { InlinePicker, NoSuggestions } from '@/pickers'

const EMPTY_PARTICIPANTS: string[] = []

interface PickerProps {
  /** Trigger label, e.g. "person". */
  label:            string
  /** Already in this event, so neither suggested nor addable. */
  placed:           string[]
  allParticipants?: string[]
  onPick:           (name: string) => void
  /** The picker's heading; "Add person" by default. */
  title?:           string
  /** A line under the heading. */
  hint?:            string
}

/** "+ label" chip that opens the name picker. */
export function PersonPicker(props: PickerProps) {
  const { label, placed, onPick, hint } = props
  const title = props.title ?? 'Add person'
  const allParticipants = props.allParticipants ?? EMPTY_PARTICIPANTS
  const existing = new Set(placed.map(p => p.trim()))
  const canAddNew = (query: string) => query.trim().length > 0 && !existing.has(query.trim())

  function add(name: string) {
    const trimmed = name.trim()
    if (!trimmed || existing.has(trimmed)) return false
    onPick(trimmed)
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
              <Plus className="size-3.25 opacity-60" />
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
    <InlinePicker
      className="inline-block"
      trigger={open => <AddChip label={label} onClick={open} />}
      placeholder="Name…"
      title={title}
      hint={hint}
      inputClassName="flex items-center rounded-lg"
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
  )
}

interface Props {
  participants:     string[]
  onChange:         (next: string[]) => void
  allParticipants?: string[]
  /** Everyone placed elsewhere in the event, on top of `participants`. */
  elsewhere?:       string[]
}

// Defaults are taken via `??` in the body rather than as destructured-parameter
// defaults — that shape makes babel-plugin-react-compiler silently skip
// memoizing this component. See OccurrenceCard.tsx for the full rationale.
/** A chip per person and the "+ person" picker, for the caller's flex row. */
export function PersonChips(props: Props) {
  const { participants, onChange, allParticipants } = props
  const elsewhere = props.elsewhere ?? EMPTY_PARTICIPANTS

  return (
    <>
      {participants.map((p, i) => (
        <TagChip
          key={p}
          label={p.trim()}
          interactive
          onRemove={() => onChange(participants.filter((_, j) => j !== i))}
        />
      ))}
      <PersonPicker
        label="person"
        placed={[...participants, ...elsewhere]}
        allParticipants={allParticipants}
        onPick={name => onChange([...participants, name])}
      />
    </>
  )
}

export default function ParticipantsRow(props: Props) {
  return (
    <div className="flex flex-wrap gap-2 items-center">
      <Users size={19} className="text-muted-foreground" />
      <PersonChips {...props} />
    </div>
  )
}
