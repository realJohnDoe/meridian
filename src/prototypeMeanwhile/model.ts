/**
 * PROTOTYPE for realJohnDoe/meridian#1657. Throwaway: never merge to main.
 *
 * Question: is a "Meanwhile" part on an event quick and clear enough, on a
 * phone, to plan who is doing what and who is with which child?
 *
 * Three variants, switchable via `?variant=A|B|C`, inside the existing entry
 * editor, agenda and day view:
 *   A Rows   each group is a row under the participants; a text line on the card
 *   B Board  a people × groups grid; initials grouped into pods on the card
 *   C Split  a build-the-groups sheet; each group is its own card / lane
 *
 * Groups live only in this module's memory. Nothing is parsed or saved.
 */
import { useSyncExternalStore } from 'react'
import { addDays, startOfToday } from 'date-fns'
import { fmtISO } from '@/model'
import type { Occurrence } from '@/types'

export type Variant = 'A' | 'B' | 'C'
export const VARIANTS: Record<Variant, string> = { A: 'Rows', B: 'Board', C: 'Split' }
export const isVariant = (v: unknown): v is Variant => v === 'A' || v === 'B' || v === 'C'

export interface Group { title?: string; participants: string[] }

interface State {
  variant: Variant
  /** By entry key, or `key@date` for one occurrence of a series. */
  groups: Record<string, Group[]>
  /** Goes into the agenda's filterKey, so its section cache notices an edit. */
  version: number
}

const day = (n: number) => fmtISO(addDays(startOfToday(), n))
const key = (slug: string) => `example::${slug}`

const fromUrl = new URLSearchParams(window.location.search).get('variant')
let state: State = {
  variant: isVariant(fromUrl) ? fromUrl : 'A',
  version: 0,
  groups: {
    [key('s1-karate')]: [{ participants: ['Sam', 'Mia'] }],
    [key('s2-swimming')]: [{ participants: ['Sam', 'Ben'] }],
    [key('s3-dinner')]: [{ participants: ['Grandma', 'Mia', 'Ben'] }],
    [key('s4-swimming')]: [{ title: 'Football', participants: ['Sam', 'Ben'] }],
    [key('s5-weekly-karate')]: [{ participants: ['Sam', 'Mia'] }],
    [`${key('s5-weekly-karate')}@${day(12)}`]: [{ participants: ['Grandma', 'Mia'] }],
    [key('s7-karate')]: [{ participants: ['Sam', 'Mia'] }],
  },
}

const listeners = new Set<() => void>()
function set(next: Partial<State>) {
  state = { ...state, ...next, version: state.version + 1 }
  listeners.forEach(l => { l() })
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export const usePrototype = () => useSyncExternalStore(subscribe, () => state)
export const setVariant = (variant: Variant) => { if (variant !== state.variant) set({ variant }) }
export const setGroups = (k: string, groups: Group[]) => { set({ groups: { ...state.groups, [k]: groups } }) }
/** A new entry's groups move from the draft slot to its file once it has one. */
export function adoptDraft(from: string, to: string) {
  const { [from]: draft, ...rest } = state.groups
  if (draft) set({ groups: { ...rest, [to]: draft } })
}

export const groupsAt = (s: State, entryKey: string, date?: string): Group[] =>
  s.groups[`${entryKey}@${date}`] ?? s.groups[entryKey] ?? []

export const allGroupPeople = (s: State): string[] =>
  Object.values(s.groups).flat().flatMap(g => g.participants)

// ── Wording ─────────────────────────────────────────────────────

export const list = (names: string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** "Sam with Mia", "Football: Sam with Ben". */
export function phrase(g: Group): string {
  const [first = '', ...rest] = g.participants
  const who = rest.length ? `${first} with ${list(rest)}` : first
  return g.title ? (who ? `${g.title}: ${who}` : g.title) : who
}

// ── Seen from one person's side ─────────────────────────────────

/** Set on an occurrence the filter keeps only because of a Meanwhile group. */
export interface Aside { group: Group; eventTitle: string; eventPeople: string[] }
type MaybeAside = Occurrence & { aside?: Aside }
export const asideOf = (o: Occurrence): Aside | undefined => (o as MaybeAside).aside

/**
 * `occ` as the people `isVisible` lets through see it: unchanged when one of
 * them is on the event itself, retitled ("With Mia") when they are only in one
 * of its groups, null when they are in neither.
 */
export function seenBy(occ: Occurrence, isVisible: (p: string) => boolean): Occurrence | null {
  const { participants, title } = occ.metadata
  if (participants.some(isVisible)) return occ
  const mine = groupsAt(state, occ.entryKey, occ.date).filter(g => g.participants.some(isVisible))
  const group = mine[0]
  if (!group) return null
  if (mine.length > 1) return occ
  const visible = group.participants.filter(isVisible)
  const others = group.participants.filter(p => !isVisible(p))
  const together = others.length ? `with ${list(others)}` : visible.length > 1 ? phrase({ participants: visible }) : ''
  const name = group.title ? [group.title, together].filter(Boolean).join(' ') : together || `During ${title}`
  const aside: MaybeAside = {
    ...occ,
    metadata: { ...occ.metadata, title: name.charAt(0).toUpperCase() + name.slice(1), participants: group.participants },
    aside: { group, eventTitle: title, eventPeople: participants },
  }
  return aside
}

/** Everything a card or block shows beside its own title: the other things going on. */
export function alongside(occ: Occurrence, groups: Group[]): Group[] {
  const aside = asideOf(occ)
  if (!aside) return groups
  return [{ title: aside.eventTitle, participants: aside.eventPeople }, ...groups.filter(g => g !== aside.group)]
}

// ── Sample data ─────────────────────────────────────────────────

/** Situation n is n days from today; 5's exception is a week later. */
export const SITUATIONS: { label: string; date: string }[] = [
  { label: '1 Karate, Sam has Mia', date: day(1) },
  { label: '2 Swimming, Sam has Ben', date: day(2) },
  { label: '3 Dinner, Grandma has both', date: day(3) },
  { label: '4 Swimming and football', date: day(4) },
  { label: '5 Weekly karate', date: day(5) },
  { label: '5 …with Grandma instead', date: day(12) },
  { label: '6 Party drop-off', date: day(6) },
  { label: '7 Sam takes over early', date: day(7) },
]
export const PEOPLE = ['Alex', 'Sam', 'Mia', 'Ben', 'Grandma']

const WEEKDAYS = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa']

function entry(id: string, title: string, n: number, time: string, duration: string, people: string[], body: string, extra = '') {
  return {
    id,
    content: `---\ntitle: ${title}\ndate: "${day(n)}"\ntime: "${time}"\nduration: ${duration}\nparticipants: [${people.join(', ')}]\n${extra}---\n\n${body}`,
  }
}

export const SAMPLE_ENTRIES = [
  entry('s1-karate', 'Karate', 1, '16:00', '1h', ['Alex'], 'Situation 1: Alex at karate, Sam with Mia.'),
  entry('s2-swimming', 'Swimming', 2, '15:00', '90m', ['Alex', 'Mia'], 'Situation 2: Alex takes Mia swimming, Sam with Ben.'),
  entry('s3-dinner', 'Dinner', 3, '19:00', '2h', ['Alex', 'Sam'], 'Situation 3: Alex and Sam at dinner, Grandma with Mia and Ben.'),
  entry('s4-swimming', 'Swimming', 4, '10:00', '90m', ['Alex', 'Mia'], 'Situation 4: Alex takes Mia swimming while Sam takes Ben to football.'),
  entry('s5-weekly-karate', 'Karate class', 5, '16:00', '1h', ['Alex'],
    'Situation 5: weekly karate where Grandma, not Sam, has Mia on one date (the second one).',
    `repeat:\n  type: schedule\n  freq: weekly\n  byweekday: [${WEEKDAYS[addDays(startOfToday(), 5).getDay()]}]\n`),
  entry('s6-party', 'Birthday party', 6, '14:00', '3h', ['Mia'], 'Situation 6: Alex drives Mia to a birthday party and does not stay.'),
  entry('s6-drive', 'Drive to the party', 6, '13:30', '30m', ['Alex', 'Mia'],
    'Situation 6, the workaround: a separate entry for the drop-off. Moving the party does not move it. The pick-up would be a third entry.'),
  entry('s7-karate', 'Karate', 7, '16:00', '1h', ['Alex'], 'Situation 7: Sam takes over an hour before karate starts.'),
  entry('s7-takeover', 'Sam has Mia', 7, '15:00', '1h', ['Sam', 'Mia'],
    'Situation 7, the workaround: a separate entry for the hour before. Moving or cancelling karate does not touch it.'),
]
