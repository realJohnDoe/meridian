/** PROTOTYPE for #1619, not to be merged: a new entry with and without the Task / Event / Note switch. */
import { useState } from 'react'
import { toast } from 'sonner'
import { fmtISO, parseDateString } from '@/model'
import { PRIORITY_LABELS } from '@/occView'
import { addDays, fmtShort } from '@/format'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/cn'
import { itemTypeOf, type EntryState, type ItemType } from './state'

type Variant = 1 | 2 | 3
const VARIANTS: [Variant, string][] = [[1, 'Today'], [2, 'No switch'], [3, 'Quiet']]
const KEY = 'meridian.proto1619'

export function useVariant() {
  const [variant, set] = useState<Variant>(() => (Number(localStorage.getItem(KEY)) || 1) as Variant)
  return [variant, (v: Variant) => { localStorage.setItem(KEY, String(v)); set(v) }] as const
}

export function VariantBar({ variant, onChange }: { variant: Variant; onChange: (v: Variant) => void }) {
  return (
    <div data-proto-bar className="fixed bottom-3 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full bg-foreground p-1 text-xs text-background shadow-lg">
      <span className="pl-2 font-mono text-2xs opacity-70">#1619</span>
      {VARIANTS.map(([v, name]) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === variant}
          className="h-8 rounded-full px-2.5 whitespace-nowrap aria-pressed:bg-background aria-pressed:text-foreground"
          onClick={() => { onChange(v) }}
        >{v} {name}</button>
      ))}
    </div>
  )
}

/** `entry` as `type`. Unlike today's switch, it also drops a repeat the new type can't carry. */
export function retype(entry: EntryState, type: ItemType): EntryState {
  const scheduled =
    type === 'note' ? null
    : type === 'event' ? entry.scheduled ?? { date: fmtISO(new Date()), time: '' }
    : entry.scheduled
  const tracked = type === 'task'
  const keepsRepeat = entry.repeat?.type === 'after_completion' ? tracked : !!scheduled
  return {
    ...entry, tracked, scheduled,
    done: tracked && entry.done,
    priority: tracked ? entry.priority : null,
    repeat: keepsRepeat ? entry.repeat : null,
  }
}

/** Names what `next` drops beyond the thing tapped and offers it back. Silent when nothing the user set is lost. */
export function toastLoss(prev: EntryState, next: EntryState, undo: () => void) {
  const lost = [
    prev.priority && !next.priority && `priority ${PRIORITY_LABELS[prev.priority]}`,
    prev.done && !next.done && 'done',
    prev.repeat && !next.repeat && 'repeat',
    // Today with no time is only the default.
    prev.scheduled && !next.scheduled && (prev.scheduled.time || prev.scheduled.date !== fmtISO(new Date())) && 'date',
  ].filter(Boolean)
  if (lost.length) toast(`Removed ${lost.join(', ')}`, { action: { label: 'Undo', onClick: undo } })
}

function dayWord(date: string) {
  const today = new Date()
  if (date === fmtISO(today)) return 'today'
  if (date === fmtISO(addDays(today, 1))) return 'tomorrow'
  return fmtShort(parseDateString(date) ?? new Date(date))
}

const TYPE_NAMES: Record<ItemType, string> = { task: 'Task', event: 'Event', note: 'Note' }

/** Variant 3: the resulting type in words, which is also how to change it. */
export function QuietType({ entry, onChange, className }: { entry: EntryState; onChange: (t: ItemType) => void; className?: string }) {
  const type = itemTypeOf(entry)
  return (
    <Select value={type} onValueChange={v => { onChange(v as ItemType) }}>
      <SelectTrigger aria-label="Type" className={cn(className)}>
        <SelectValue>{TYPE_NAMES[type]}{entry.scheduled && ` · ${dayWord(entry.scheduled.date)}`}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {(['task', 'event', 'note'] as const).map(t => <SelectItem key={t} value={t}>{TYPE_NAMES[t]}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
