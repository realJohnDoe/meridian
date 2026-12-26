import { useState } from 'react'
import { flushSync } from 'react-dom'
import { CalendarDays, SquarePen } from 'lucide-react'
import { AddChip } from '@/components'
import type { RouteSeed } from '@/entryRoute'
import type { EntryKey } from '@/fileIO'
import { useToday } from '@/hooks'
import { fmtISO } from '@/model'
import { createEntry, newEntryFields, newEntryLists, newEntryVault } from '@/newEntry'
import { DatePickerDialog, ListedOnRow } from '@/pickers'
import { useStore } from '@/store'

export interface CreateOptionsProps {
  seed: RouteSeed
  /** Where an entry started from `seed` is filed, e.g. "today". */
  destination: string
  onChange: (choice: Pick<RouteSeed, 'date' | 'lists'>) => void
  /** Puts the focus back in the search field, so Enter adds the entry. */
  focusInput: () => void
  /** Opens the full form with what has been typed and set. Omitted where the search bar's "+" stays in reach. */
  onMoreDetails?: () => void
}

/** The line under the Create row: the date and lists the entry gets, each changeable before adding it. */
export default function CreateOptions({ seed, destination, onChange, focusInput, onMoreDetails }: CreateOptionsProps) {
  const roots = useStore(s => s.roots)
  const today = useToday()
  const [dateOpen, setDateOpen] = useState(false)
  const vaultId = newEntryVault(seed.vault)
  if (!vaultId) return null
  const lists = newEntryLists(vaultId, roots, seed)

  function setLists(next: EntryKey[]) {
    onChange({ lists: next })
    focusInput()
  }

  return (
    <div role="group" aria-label="New entry options" className="flex flex-wrap items-center gap-x-1.5 gap-y-3 px-3 py-3 text-xs text-muted-foreground">
      Adds to
      {/* A note has no date. */}
      {seed.itemType === 'note'
        ? <span>{destination}</span>
        : <AddChip icon={CalendarDays} label={destination} name={`Date: ${destination}`} onClick={() => setDateOpen(true)} />}
      <ListedOnRow
        standalone
        label=""
        className="contents"
        linkedKeys={lists}
        entryKey={undefined}
        vaultId={vaultId}
        roots={roots}
        onAdd={key => { setLists([...lists, key]) }}
        onRemove={key => { setLists(lists.filter(k => k !== key)) }}
        // A list is a plain note, as in the editor. Undoing the task keeps it.
        onCreate={title => {
          const name = title.trim()
          if (name) setLists([...lists, createEntry(newEntryFields(vaultId, name, { itemType: 'note' }), vaultId)])
        }}
        onPickerClose={focusInput}
      />
      {onMoreDetails && <AddChip icon={SquarePen} label="More details" onClick={onMoreDetails} />}
      <DatePickerDialog
        open={dateOpen}
        initialDate={seed.date === undefined ? fmtISO(today) : seed.date ?? ''}
        onConfirm={date => { onChange({ date }) }}
        onRemove={seed.date === null ? undefined : () => { onChange({ date: null }) }}
        removeLabel="No date"
        onClose={() => {
          // eslint-disable-next-line @eslint-react/dom-no-flush-sync -- the dialog must have closed first: an open one pulls the focus back
          flushSync(() => { setDateOpen(false) })
          focusInput()
        }}
      />
    </div>
  )
}
