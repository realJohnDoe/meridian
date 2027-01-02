import { useState } from 'react'
import { flushSync } from 'react-dom'
import { CalendarDays, Undo2 } from 'lucide-react'
import { AddChip } from '@/components'
import { Button } from '@/components/primitives/button'
import type { RouteSeed } from '@/entryRoute'
import type { EntryKey } from '@/fileIO'
import { addDays, fmtDay, sameDay } from '@/format'
import { useToday } from '@/hooks'
import { fmtISO, formatHHMM, parseDateString } from '@/model'
import { createEntry, newEntryFields, newEntryLists, newEntryVault } from '@/newEntry'
import { DatePickerDialog, ListedOnRow } from '@/pickers'
import { useStore } from '@/store'
import { typedDate } from '@/typedDate'

export interface CreateOptionsProps {
  /** The text typed so far, which may name a date. */
  query: string
  seed: RouteSeed
  /** Where an entry started from `seed` is filed, e.g. "today". */
  destination: string
  /** The folder the entry is saved to, named only while there is more than one. */
  folder?: string
  /** The title the entry gets when the typed date was applied; the Create row shows it in place of `query`. */
  title?: string
  /** Present while the typed date is applied: puts the whole text back as the title, with the original date. */
  onKeepText?: () => void
  /** `title` replaces the typed text. */
  onChange: (choice: Pick<RouteSeed, 'date' | 'time' | 'lists'>, title?: string) => void
  /** Puts the focus back in the search field, so Enter adds the entry. */
  focusInput: () => void
  /** Opens the full form with what has been typed and set. Omitted where the search bar's "+" stays in reach. */
  onMoreDetails?: () => void
}

/** The date and time typed in `query`, to set with one tap, when Enter alone leaves them in the text: "Read Monday magazine" is a title. */
function TypedDateChip({ query, seed, onChange, focusInput }: Omit<CreateOptionsProps, 'destination' | 'folder'>) {
  const today = useToday()
  const hour12 = useStore(s => s.localePrefs.hour12)
  const typed = typedDate(query, today)
  // A day that can't be read leaves nothing to set.
  if (!typed || typed.date === null) return null
  const { title, time } = typed
  const date = typed.date ?? seed.date ?? fmtISO(today)
  const day = parseDateString(date)!
  const dayLabel = sameDay(day, today) ? 'Today' : sameDay(day, addDays(today, 1)) ? 'Tomorrow' : fmtDay(day)
  const label = time ? `${dayLabel}, ${formatHHMM(time, hour12)}` : dayLabel
  return (
    <AddChip
      label={label}
      name={`Set date: ${label}`}
      onClick={() => {
        onChange({ date, ...(time && { time }) }, title)
        focusInput()
      }}
    />
  )
}

/** The lower half of the new entry's sheet, under the Create row: the date and lists the entry gets, each changeable before adding it. */
export default function CreateOptions(props: CreateOptionsProps) {
  const { seed, destination, folder, onChange, focusInput, onMoreDetails, onKeepText } = props
  const roots = useStore(s => s.roots)
  const today = useToday()
  const [dateOpen, setDateOpen] = useState(false)
  const vaultId = newEntryVault(seed.vault)
  // Typed text with a day that can't be read: say there is no date, not where that files it.
  const dateLabel = onKeepText && seed.date === null ? 'No date' : destination
  if (!vaultId) return null
  const lists = newEntryLists(vaultId, roots, seed)

  function setLists(next: EntryKey[]) {
    onChange({ lists: next })
    focusInput()
  }

  return (
    <div role="group" aria-label="New entry options" className="flex flex-wrap items-center gap-x-1.5 gap-y-3 rounded-b-[20px] bg-card pl-[54px] pr-3 pt-1 pb-3.5 text-sm text-muted-foreground">
      {/* A note has no date. */}
      {seed.itemType === 'note'
        ? <span>{destination}</span>
        : <>
            <AddChip icon={CalendarDays} label={dateLabel} name={`Date: ${dateLabel}`} set onClick={() => setDateOpen(true)} />
            {onKeepText
              ? <AddChip icon={Undo2} label="Keep as text" onClick={() => { onKeepText(); focusInput() }} />
              : <TypedDateChip {...props} />}
          </>}
      {/* Plain text: changing the folder is in "More details". */}
      {folder && <span className="max-w-40 truncate">in {folder}</span>}
      <ListedOnRow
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
      {/* Opens the form rather than setting a value, so it is not a chip. */}
      {onMoreDetails && (
        <Button variant="link" className="relative ml-auto h-7 px-1 text-[0.8125rem] text-primary-text before:absolute before:-inset-y-[9px] before:inset-x-0 before:content-['']" onClick={onMoreDetails}>
          More details
        </Button>
      )}
      <DatePickerDialog
        open={dateOpen}
        initialDate={seed.date === undefined ? fmtISO(today) : seed.date ?? ''}
        onConfirm={date => { onChange({ date }) }}
        onRemove={seed.date === null ? undefined : () => { onChange({ date: null, time: undefined }) }}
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
