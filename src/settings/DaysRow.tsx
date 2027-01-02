import { useState } from 'react'
import { Input } from '@/components/primitives/input'
import { AlertDialog, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { ConfirmDialogContent, AlertDialogAction, AlertDialogCancel, AlertDialogHeader } from '@/components/primitives/alert-dialog'
import { useStore } from '@/store'
import { setVaultDeleteAfterDays } from '@/storage'
import type { VaultRef } from '@/vaultRef'
import { SettingsRow } from './SettingsSection'
import { archivedEntriesFor } from './archivedEntries'
import type { ArchivedEntry } from './archivedEntries'

/** A century: far enough for "never", near enough that the date it gives still exists. */
const MAX_DAYS = 36_500

/** How many of the entries about to be deleted the dialog names. */
const NAMED_ENTRIES = 5

/** A setting that is a number of days, or off when blank. `onChange` gets null for off, and `revert` puts the field back. */
export function DaysRow({ label, description, days, onChange }: {
  label: string
  description: string
  days: number | undefined
  onChange: (days: number | null, revert: () => void) => void
}) {
  const saved = days?.toString() ?? ''
  const [text, setText] = useState(saved)

  function handleBlur() {
    const parsed = parseInt(text, 10)
    const next = parsed > 0 ? Math.min(parsed, MAX_DAYS) : null
    setText(next?.toString() ?? '')
    if (next !== (days ?? null)) onChange(next, () => { setText(saved) })
  }

  return (
    <SettingsRow label={label} description={description}>
      <Input
        type="number"
        min={1}
        max={MAX_DAYS}
        inputMode="numeric"
        placeholder="Off"
        aria-label={label}
        value={text}
        onChange={e => { setText(e.target.value) }}
        onBlur={handleBlur}
        className="w-20"
      />
    </SettingsRow>
  )
}

interface Pending {
  days: number
  due: ArchivedEntry[]
  revert: () => void
}

/**
 * "Delete archived entries after". A value that makes entries due right away is
 * saved only once the user confirms: the next sync's sweep deletes whatever the
 * saved value says is due.
 */
export function DeleteAfterRow({ vault }: { vault: VaultRef }) {
  const roots = useStore(s => s.roots)
  const [pending, setPending] = useState<Pending | null>(null)
  const local = vault.kind === 'local'
  const one = pending?.due.length === 1

  function handleChange(days: number | null, revert: () => void) {
    const now = new Date()
    // The same test the sweep applies (`storage/retentionSweep.ts`).
    const due = days === null
      ? []
      : archivedEntriesFor(roots, vault.id, days).filter(({ fate }) => fate instanceof Date && fate <= now)
    if (days !== null && due.length > 0) setPending({ days, due, revert })
    else void setVaultDeleteAfterDays(vault.id, days)
  }

  function cancel() {
    pending?.revert()
    setPending(null)
  }

  return (
    <>
      <DaysRow
        label="Delete archived entries after"
        description={`Delete an entry this many days after it was archived. ${local
          ? 'In a local folder this is permanent.'
          : 'The repository\'s history still has it.'} An entry can be set to Keep to skip this. Leave blank to turn it off.`}
        days={vault.deleteAfterDays}
        onChange={handleChange}
      />
      <AlertDialog open={pending !== null}>
        {pending && (
          <ConfirmDialogContent onEscapeKeyDown={cancel}>
            <AlertDialogHeader className="text-left">
              <AlertDialogTitle>Delete {pending.due.length} archived {one ? 'entry' : 'entries'}?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2">
                  <ul className="list-disc pl-5 wrap-anywhere">
                    {pending.due.slice(0, NAMED_ENTRIES).map(({ key, title }) => <li key={key}>{title}</li>)}
                  </ul>
                  {pending.due.length > NAMED_ENTRIES && <p>and {pending.due.length - NAMED_ENTRIES} more</p>}
                  <p>
                    {one ? 'It' : 'They'} will be deleted at the next sync.{' '}
                    {local ? 'This can’t be undone.' : `The repository’s history still has ${one ? 'it' : 'them'}.`}
                  </p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={cancel}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => { setPending(null); void setVaultDeleteAfterDays(vault.id, pending.days) }}
              >
                Delete after {pending.days} {pending.days === 1 ? 'day' : 'days'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </ConfirmDialogContent>
        )}
      </AlertDialog>
    </>
  )
}
