import { NO_PARTICIPANT } from '@/store'
import { fmtMeanwhileGroup, joinNames } from '@/format'
import type { MeanwhileGroup, Occurrence } from '@/types'

/** What a group's side of the event is called: "With Mia", "Football with Ben". */
function titleFor(group: MeanwhileGroup, eventTitle: string, hidden: string[]): string {
  const others = joinNames(group.participants.filter(p => hidden.includes(p)))
  if (others) return group.title ? `${group.title} with ${others}` : `With ${others}`
  if (group.title) return group.title
  return group.participants.length > 1 ? fmtMeanwhileGroup(group) : `During ${eventTitle}`
}

function fromTheirSide(occ: Occurrence, hidden: string[]): Occurrence | null {
  const { title, participants, meanwhile = [] } = occ.metadata
  const isShown = (p: string) => !hidden.includes(p)
  if (participants.length ? participants.some(isShown) : isShown(NO_PARTICIPANT)) return occ
  // An undated entry has no "while", and its lists don't show its groups.
  const [group, ...more] = occ.date ? meanwhile.filter(g => g.participants.some(isShown)) : []
  if (!group) return null
  if (more.length > 0) return occ
  return { ...occ, seenAs: {
    title: titleFor(group, title, hidden),
    participants: group.participants,
    meanwhile: [{ title, participants }, ...meanwhile.filter(g => g !== group)],
  } }
}

/** The last answer per occurrence, so filtering again keeps its identity and its row doesn't re-render. */
const cache = new WeakMap<Occurrence, { hidden: string[]; seen: Occurrence | null }>()

/**
 * `occ` as the people who aren't `hidden` see it: itself when one of them takes
 * part, with a `seenAs` when they are only in one of its `meanwhile` groups,
 * null when they are in neither. In several groups there is no one side to
 * show, so it stays itself.
 *
 * `hidden` is one vault's list from the store, which replaces it on every change.
 */
export function seenBy(occ: Occurrence, hidden: string[]): Occurrence | null {
  const cached = cache.get(occ)
  if (cached?.hidden === hidden) return cached.seen
  const seen = fromTheirSide(occ, hidden)
  cache.set(occ, { hidden, seen })
  return seen
}
