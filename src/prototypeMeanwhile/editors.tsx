/** PROTOTYPE (#1657): the three ways to enter Meanwhile groups in the entry editor. */
import { useEffect, useState } from 'react'
import { Check, Plus, UsersRound, X } from 'lucide-react'
import { AddChip, TagChip } from '@/components'
import { Button } from '@/components/primitives/button'
import { IconButton } from '@/components/primitives/icon-button'
import { CommandGroup, CommandItem } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { InlinePicker, NoSuggestions, ResponsiveModal, ResponsiveModalContent, ResponsiveModalTitle } from '@/pickers'
import { cn } from '@/lib/cn'
import { adoptDraft, allGroupPeople, groupsAt, list, phrase, setGroups, usePrototype, type Group } from './model'

interface EditorProps {
  title: string
  participants: string[]
  onParticipants: (next: string[]) => void
  groups: Group[]
  onGroups: (next: Group[]) => void
  /** Everyone the vault has seen. */
  people: string[]
}

const uniq = (xs: string[]) => [...new Set(xs)]
const nonEmpty = (gs: Group[]) => gs.filter(g => g.participants.length > 0)

export function MeanwhileEditor({ entryKey, date, onlyThisDate, allParticipants, ...rest }: Omit<EditorProps, 'groups' | 'onGroups' | 'people'> & {
  /** Null until a new entry has a file. */
  entryKey: string | null
  date?: string
  /** Editing one occurrence of a series, so its groups override the series'. */
  onlyThisDate: boolean
  allParticipants: string[]
}) {
  const s = usePrototype()
  const slot = !entryKey ? 'draft' : onlyThisDate ? `${entryKey}@${date}` : entryKey
  // A leftover draft belongs to an editor that was closed before it had a title.
  useEffect(() => { if (!entryKey) setGroups('draft', []) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (entryKey) adoptDraft('draft', entryKey) }, [entryKey])

  const groups = entryKey ? groupsAt(s, entryKey, onlyThisDate ? date : undefined) : s.groups.draft ?? []
  const props: EditorProps = {
    ...rest,
    groups,
    onGroups: next => { setGroups(slot, next) },
    people: uniq([...allParticipants, ...allGroupPeople(s), ...rest.participants]).sort(),
  }
  const Editor = { A: RowsEditor, B: BoardEditor, C: SplitEditor }[s.variant]
  return (
    <>
      <Editor key={s.variant} {...props} />
      <details className="mt-3 text-2xs text-muted-foreground">
        <summary className="cursor-pointer">Prototype: what the file would say</summary>
        <pre className="mt-1 font-mono whitespace-pre-wrap">{toYaml(props)}</pre>
      </details>
    </>
  )
}

function toYaml({ participants, groups }: EditorProps) {
  const people = (ps: string[]) => `participants: [${ps.join(', ')}]`
  const rows = nonEmpty(groups).map(g => g.title ? `  - title: ${g.title}\n    ${people(g.participants)}` : `  - ${people(g.participants)}`)
  return [people(participants), ...(rows.length ? ['meanwhile:', ...rows] : [])].join('\n')
}

// ── A: rows under the participants ──────────────────────────────

function PersonPicker({ label, options, onPick }: { label: string; options: string[]; onPick: (name: string) => void }) {
  return (
    <InlinePicker
      className="inline-block"
      trigger={open => <AddChip label={label} onClick={open} />}
      placeholder="Name…"
      inputClassName="flex items-center rounded-md"
      listClassName="w-48"
      onInputKeyDown={(e, query, close) => {
        if (e.key !== 'Enter' || !query.trim()) return
        e.preventDefault()
        onPick(query.trim())
        close()
      }}
    >
      {(query, close) => {
        const q = query.trim()
        const hits = options.filter(p => p.toLowerCase().includes(q.toLowerCase()))
        const pick = (name: string) => { onPick(name); close() }
        if (!q && !hits.length) return <NoSuggestions>Everyone is placed</NoSuggestions>
        return (
          <CommandGroup>
            {hits.map(p => <CommandItem key={p} value={p} onSelect={() => { pick(p) }}>{p}</CommandItem>)}
            {q && !hits.includes(q) && <CommandItem value="__new__" onSelect={() => { pick(q) }}>Add "{q}"</CommandItem>}
          </CommandGroup>
        )
      }}
    </InlinePicker>
  )
}

function PeopleChips({ names, options, onChange }: { names: string[]; options: string[]; onChange: (next: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5 items-center">
      <UsersRound size={13} className="opacity-40" />
      {names.map(p => <TagChip key={p} label={p} interactive onRemove={() => { onChange(names.filter(n => n !== p)) }} />)}
      <PersonPicker label="person" options={options} onPick={p => { onChange(uniq([...names, p])) }} />
    </div>
  )
}

function RowsEditor({ participants, onParticipants, groups, onGroups, people }: EditorProps) {
  // Someone can only be in one place, so those already placed aren't offered.
  const placed = new Set([...participants, ...groups.flatMap(g => g.participants)])
  const free = people.filter(p => !placed.has(p))
  const patch = (i: number, next: Partial<Group>) => { onGroups(groups.map((g, j) => j === i ? { ...g, ...next } : g)) }
  return (
    <>
      <PeopleChips names={participants} options={free} onChange={onParticipants} />
      {groups.map((g, i) => (
        <div key={i} data-group className="mt-3 border-l-2 border-mark-event pl-3">
          <div className="flex items-center gap-1 mb-1">
            <span className="text-xs font-medium text-muted-foreground shrink-0">Meanwhile</span>
            <Input
              variant="ghost"
              className="h-9 min-w-0 flex-1 px-1"
              placeholder="what (optional)"
              aria-label="What this group does"
              value={g.title ?? ''}
              onChange={e => { patch(i, { title: e.target.value || undefined }) }}
            />
            <IconButton variant="ghost" className="text-muted-foreground shrink-0" label="Remove this group" onClick={() => { onGroups(groups.filter((_, j) => j !== i)) }}>
              <X size={14} />
            </IconButton>
          </div>
          <PeopleChips names={g.participants} options={free} onChange={ps => { patch(i, { participants: ps }) }} />
        </div>
      ))}
      <div className="mt-4">
        <PersonPicker label="meanwhile…" options={free} onPick={p => { onGroups([...groups, { participants: [p] }]) }} />
      </div>
    </>
  )
}

// ── B: people × groups board ────────────────────────────────────

function BoardEditor({ title, participants, onParticipants, groups, onGroups, people }: EditorProps) {
  const [added, setAdded] = useState<string[]>([])
  const [name, setName] = useState('')
  const rows = uniq([...people, ...added])

  /** `col` -1 is the event itself, `groups.length` the empty column that starts a new group. */
  function place(person: string, col: number) {
    const was = participants.includes(person) ? -1 : groups.findIndex(g => g.participants.includes(person))
    const inMain = participants.includes(person)
    const off = (col === -1 && inMain) || (col >= 0 && was === col)
    const cleared = groups.map(g => ({ ...g, participants: g.participants.filter(p => p !== person) }))
    if (!off && col >= 0) {
      const target = cleared[col]
      if (target) target.participants = [...target.participants, person]
      else cleared.push({ participants: [person] })
    }
    onGroups(nonEmpty(cleared))
    const main = participants.filter(p => p !== person)
    if (!off && col === -1) onParticipants([...main, person])
    else if (inMain) onParticipants(main)
  }

  const columns = [{ title, participants }, ...groups, { participants: [] as string[] }]
  const colCls = 'flex-1 basis-0 min-w-[72px]'
  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">Same column = together. Tap again to clear.</p>
      <div className="overflow-x-auto -mx-3 px-3">
        <div className="min-w-fit">
          <div className="flex items-end gap-1 border-b border-input pb-1">
            <span className="w-20 shrink-0 sticky left-0 bg-card" />
            {columns.map((c, i) => (
              <div key={i} className={cn(colCls, 'text-center text-xs font-medium')}>
                {i === 0
                  ? <span className="block truncate leading-8 text-mark-event">{title || 'This event'}</span>
                  : i <= groups.length
                    ? (
                      <Input
                        variant="ghost"
                        className="h-8 w-full text-center text-xs sm:text-xs"
                        placeholder="Meanwhile"
                        aria-label={`What group ${i} does`}
                        value={c.title ?? ''}
                        onChange={e => { onGroups(groups.map((g, j) => j === i - 1 ? { ...g, title: e.target.value || undefined } : g)) }}
                      />
                    )
                    : <span className="block leading-8 text-muted-foreground">{groups.length ? '+ Another' : '+ Meanwhile'}</span>}
              </div>
            ))}
          </div>
          {rows.map(p => (
            <div key={p} className="flex items-center gap-1 border-b border-input/50">
              <span className="w-20 shrink-0 truncate text-sm sticky left-0 z-10 bg-card py-2.5">{p}</span>
              {columns.map((c, i) => {
                const on = c.participants.includes(p)
                return (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${p}: ${i === 0 ? title || 'this event' : i <= groups.length ? `meanwhile ${i}` : 'new group'}`}
                    className={cn(colCls, 'h-11 flex items-center justify-center rounded-md hover:bg-accent')}
                    onClick={() => { place(p, i - 1) }}
                  >
                    <span className={cn(
                      'size-6 rounded-full border-2 flex items-center justify-center',
                      on ? 'bg-event border-event text-event-foreground' : 'border-input',
                      !on && i === columns.length - 1 && 'border-dashed',
                    )}>
                      {on && <Check size={14} />}
                    </span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <form
        className="flex items-center gap-1 pt-1"
        onSubmit={e => { e.preventDefault(); if (name.trim()) setAdded([...added, name.trim()]); setName('') }}
      >
        <Plus size={13} className="text-muted-foreground" />
        <Input variant="ghost" className="h-10 flex-1" placeholder="Someone else…" aria-label="Add a person" value={name} onChange={e => { setName(e.target.value) }} />
      </form>
    </div>
  )
}

// ── C: build the groups in a sheet ──────────────────────────────

function SplitEditor({ title, participants, onParticipants, groups, onGroups, people }: EditorProps) {
  const [open, setOpen] = useState(false)
  /** 0 is the event itself; i is `groups[i - 1]`. */
  const [active, setActive] = useState(0)
  const [name, setName] = useState('')
  const slots: Group[] = [{ title: title || 'This event', participants }, ...groups]
  const rows = uniq([...people, ...participants])

  function toggle(person: string) {
    const here = slots[active]?.participants.includes(person)
    const next = groups.map((g, i) => ({
      ...g,
      participants: [...g.participants.filter(p => p !== person), ...(i === active - 1 && !here ? [person] : [])],
    }))
    onGroups(next)
    const main = participants.filter(p => p !== person)
    if (active === 0 && !here) onParticipants([...main, person])
    else if (main.length !== participants.length) onParticipants(main)
  }
  function close() {
    setOpen(false)
    setActive(0)
    onGroups(nonEmpty(groups))
  }

  return (
    <>
      <button
        type="button"
        className="w-full min-h-11 flex items-center gap-2 rounded-lg border border-input px-3 py-2 text-left text-sm hover:bg-accent"
        onClick={() => { setOpen(true) }}
      >
        <UsersRound size={15} className="shrink-0 text-mark-event" />
        <span className="flex-1 min-w-0">
          {participants.length || groups.length
            ? <>
                <span className="block">{list(participants) || 'Nobody yet'}</span>
                {groups.map((g, i) => <span key={i} className="block text-muted-foreground">Meanwhile {phrase(g)}</span>)}
              </>
            : <span className="text-muted-foreground">Who is where?</span>}
        </span>
      </button>

      <ResponsiveModal open={open} onOpenChange={o => { if (!o) close() }}>
        <ResponsiveModalContent>
          <ResponsiveModalTitle>Who is where?</ResponsiveModalTitle>
          <div className="px-4 pt-3 flex flex-col gap-2 max-h-[45vh] overflow-y-auto">
            {slots.map((g, i) => (
              <div
                key={i}
                className={cn('relative rounded-lg border-2 px-3 py-2', i === active ? 'border-mark-event bg-state-selected' : 'border-input')}
              >
                <button type="button" className="absolute inset-0" aria-label={`Fill ${g.title ?? `group ${i}`}`} aria-pressed={i === active} onClick={() => { setActive(i) }} />
                <div className="flex items-center gap-2">
                  {i === 0
                    ? <span className="text-sm font-medium flex-1">{g.title}</span>
                    : (
                      <>
                        <span className="text-sm font-medium">Meanwhile</span>
                        <Input
                          variant="ghost"
                          className="relative h-7 min-w-0 flex-1"
                          placeholder="what (optional)"
                          aria-label="What this group does"
                          value={g.title ?? ''}
                          onChange={e => { onGroups(groups.map((x, j) => j === i - 1 ? { ...x, title: e.target.value || undefined } : x)) }}
                        />
                        <IconButton variant="ghost" className="relative -my-2 text-muted-foreground" label="Remove this group" onClick={() => { onGroups(groups.filter((_, j) => j !== i - 1)); setActive(0) }}>
                          <X size={14} />
                        </IconButton>
                      </>
                    )}
                </div>
                <p className={cn('text-sm', !g.participants.length && 'text-muted-foreground')}>
                  {g.participants.length ? list(g.participants) : i === active ? 'Tap people below' : 'Nobody yet'}
                </p>
              </div>
            ))}
            <Button variant="outline" size="sm" className="self-start" onClick={() => { onGroups([...groups, { participants: [] }]); setActive(groups.length + 1) }}>
              <Plus size={13} /> Meanwhile
            </Button>
          </div>
          <div className="px-4 pt-3 flex flex-wrap gap-2">
            {rows.map(p => {
              const at = slots.findIndex(g => g.participants.includes(p))
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={at === active}
                  className={cn(
                    'h-11 px-4 rounded-full border text-sm',
                    at === active ? 'bg-event border-event text-event-foreground' : 'border-input bg-secondary',
                    at >= 0 && at !== active && 'opacity-50',
                  )}
                  onClick={() => { toggle(p) }}
                >
                  {p}
                </button>
              )
            })}
            <form onSubmit={e => { e.preventDefault(); if (name.trim() && !slots[active]?.participants.includes(name.trim())) toggle(name.trim()); setName('') }}>
              <Input className="h-11 w-32 rounded-full" placeholder="+ name" aria-label="Add a person" value={name} onChange={e => { setName(e.target.value) }} />
            </form>
          </div>
          <div className="p-4 flex justify-end"><Button onClick={close}>Done</Button></div>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </>
  )
}
